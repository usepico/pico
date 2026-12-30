import * as Clock from "effect/Clock";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Fiber from "effect/Fiber";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { Admission, AuthFrame, RejectReason } from "@usepico/device-channel";
import { newUlid } from "@usepico/ulid";
import { type Device, DeviceId } from "./api.ts";
import { openStore } from "./store.ts";

const offerLasts = Duration.minutes(10);
const maxConnections = 8;

interface Offered {
  readonly secretHash: string;
  readonly expiresAt: number;
}

type Verdict = Admission | { readonly _tag: "Rejected"; readonly reason: RejectReason };

export interface Devices {
  readonly offer: Effect.Effect<{ readonly secret: string; readonly expiresAt: number }>;
  readonly list: Effect.Effect<ReadonlyArray<Device>>;
  readonly watch: Stream.Stream<ReadonlyArray<Device>>;
  readonly revoke: (id: DeviceId) => Effect.Effect<void>;
  // For before any device can connect: it ends no connection.
  readonly unpairAll: Effect.Effect<void>;
  // Until its scope closes, the fiber that ran this is interrupted when the device is revoked, or when
  // 8 newer connections of the device have proven their credential.
  readonly authenticate: (auth: AuthFrame) => Effect.Effect<Verdict, never, Scope.Scope>;
}

const rejected = (reason: RejectReason): Verdict => ({ _tag: "Rejected", reason });

const encoder = new TextEncoder();

// hostName is read each time a device pairs, so that a rename of the computer reaches the next one.
export const openDevices = (dir: string, hostName: Effect.Effect<string>) =>
  Effect.gen(function* () {
    const store = yield* openStore(dir);
    const random = yield* SecureRandom.SecureRandom;
    const digest = yield* Digest.Digest;
    let offered: Offered | undefined;
    const changes = yield* SubscriptionRef.make(0);
    const changed = SubscriptionRef.update(changes, (count) => count + 1);
    // Each device's connections. The proven ones are in the order they were proven in.
    const live = new Map<string, Map<Fiber.Fiber<unknown, unknown>, "checking" | "proven">>();

    const newSecret = Effect.map(random.randomBytes(32), Base64Url.encode);
    const hash = (secret: string) => digest.digestHex(Digest.sha256, encoder.encode(secret));

    // Answers what to run once the credential is proven, which waits for the oldest connections over the
    // cap to end.
    const track = (id: string) =>
      Effect.withFiber((fiber) => {
        const fibers = live.get(id) ?? new Map<typeof fiber, "checking" | "proven">();
        live.set(id, fibers.set(fiber, "checking"));
        const proven = Effect.suspend(() => {
          fibers.delete(fiber);
          fibers.set(fiber, "proven");
          const all = [...fibers].flatMap(([each, stage]) => (stage === "proven" ? [each] : []));
          return Fiber.interruptAll(all.slice(0, -maxConnections));
        });
        return Effect.as(
          Effect.addFinalizer(() =>
            Effect.sync(() => {
              fibers.delete(fiber);
              if (fibers.size === 0) live.delete(id);
            }),
          ),
          proven,
        );
      });

    const pair = Effect.fnUntraced(function* (secret: string, name: string) {
      const secretHash = yield* hash(secret);
      const now = yield* Clock.currentTimeMillis;
      if (offered?.secretHash !== secretHash) return rejected("unknown");
      if (now >= offered.expiresAt) return rejected("expired");
      offered = undefined;
      const host = yield* hostName;
      const id = DeviceId.make(yield* newUlid);
      const token = yield* newSecret;
      const proven = yield* track(id);
      yield* store
        .insert({ id, name, pairedAt: now, lastSeenAt: now }, yield* hash(token))
        .pipe(Effect.andThen(changed), Effect.uninterruptible);
      yield* proven;
      return { _tag: "Paired", deviceId: id, token, hostName: host } satisfies Verdict;
    });

    const resume = Effect.fnUntraced(function* (id: string, token: string) {
      // Before the row is read, so that a revoke either removes the row first or finds this fiber.
      const proven = yield* track(id);
      if (yield* store.seen(id, yield* hash(token), yield* Clock.currentTimeMillis)) {
        yield* proven;
        return { _tag: "Accepted" } satisfies Verdict;
      }
      return rejected((yield* store.has(id)) ? "unknown" : "revoked");
    });

    const devices: Devices = {
      offer: Effect.gen(function* () {
        const secret = yield* newSecret;
        const expiresAt = (yield* Clock.currentTimeMillis) + Duration.toMillis(offerLasts);
        offered = { secretHash: yield* hash(secret), expiresAt };
        return { secret, expiresAt };
      }),
      list: store.list,
      watch: Stream.mapEffect(SubscriptionRef.changes(changes), () => store.list),
      // A device may revoke itself: its connection's end interrupts this call, which must still
      // finish, and waits for no more than that connection to let go of its sockets.
      revoke: (id) =>
        Effect.uninterruptible(
          Effect.gen(function* () {
            const removed = yield* store.remove(id);
            yield* Fiber.interruptAll(live.get(id)?.keys() ?? []);
            // The device may have made the link, and is sent no other now that it is cut off.
            if (removed) offered = undefined;
            // Once the link is void, so that one made on seeing the new list stays valid.
            if (removed) yield* changed;
          }),
        ),
      unpairAll: store.clear,
      authenticate: (auth) =>
        auth._tag === "Pair"
          ? pair(auth.secret, auth.deviceName)
          : resume(auth.deviceId, auth.token),
    };
    return devices;
  }).pipe(Effect.provide([SecureRandom.layerWebCrypto, Digest.layerWebCrypto]));
