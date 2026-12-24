import * as Clock from "effect/Clock";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Fiber from "effect/Fiber";
import type * as Scope from "effect/Scope";
import type { Admission, AuthFrame, RejectReason } from "@usepico/relay-channel";
import { newUlid } from "@usepico/ulid";
import { type Device, DeviceId } from "./api.ts";
import { openStore } from "./store.ts";

const offerLasts = Duration.minutes(10);

interface Offered {
  readonly secretHash: string;
  readonly expiresAt: number;
}

type Verdict = Admission | { readonly _tag: "Rejected"; readonly reason: RejectReason };

export interface Devices {
  readonly offer: Effect.Effect<{ readonly secret: string; readonly expiresAt: number }>;
  readonly list: Effect.Effect<ReadonlyArray<Device>>;
  readonly revoke: (id: DeviceId) => Effect.Effect<void>;
  // Until its scope closes, revoking the device interrupts the fiber that ran this.
  readonly authenticate: (auth: AuthFrame) => Effect.Effect<Verdict, never, Scope.Scope>;
}

const rejected = (reason: RejectReason): Verdict => ({ _tag: "Rejected", reason });

const encoder = new TextEncoder();

export const openDevices = (dir: string) =>
  Effect.gen(function* () {
    const store = yield* openStore(dir);
    const random = yield* SecureRandom.SecureRandom;
    const digest = yield* Digest.Digest;
    let offered: Offered | undefined;
    const live = new Map<string, Set<Fiber.Fiber<unknown, unknown>>>();

    const newSecret = Effect.map(random.randomBytes(32), Base64Url.encode);
    const hash = (secret: string) => digest.digestHex(Digest.sha256, encoder.encode(secret));

    const cutWhenRevoked = (id: string) =>
      Effect.withFiber((fiber) => {
        const fibers = live.get(id) ?? new Set();
        live.set(id, fibers.add(fiber));
        return Effect.addFinalizer(() =>
          Effect.sync(() => {
            fibers.delete(fiber);
            if (fibers.size === 0) live.delete(id);
          }),
        );
      });

    const pair = Effect.fnUntraced(function* (secret: string, name: string) {
      const secretHash = yield* hash(secret);
      const now = yield* Clock.currentTimeMillis;
      if (offered?.secretHash !== secretHash) return rejected("unknown");
      if (now >= offered.expiresAt) return rejected("expired");
      offered = undefined;
      const id = DeviceId.make(yield* newUlid);
      const token = yield* newSecret;
      yield* cutWhenRevoked(id);
      yield* store.insert({ id, name, pairedAt: now, lastSeenAt: now }, yield* hash(token));
      return { _tag: "Paired", deviceId: id, token } satisfies Verdict;
    });

    const resume = Effect.fnUntraced(function* (id: string, token: string) {
      // Before the row is read, so that a revoke either removes the row first or finds this fiber.
      yield* cutWhenRevoked(id);
      if (yield* store.seen(id, yield* hash(token), yield* Clock.currentTimeMillis))
        return { _tag: "Accepted" } satisfies Verdict;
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
      // A phone may revoke itself: its connection's end interrupts this call, which must still
      // finish, and waits for no more than that connection to let go of its sockets.
      revoke: (id) =>
        Effect.uninterruptible(
          Effect.gen(function* () {
            const removed = yield* store.remove(id);
            yield* Fiber.interruptAll(live.get(id) ?? []);
            // The phone may have made the link, and is sent no other now that it is cut off.
            if (removed) offered = undefined;
          }),
        ),
      authenticate: (auth) =>
        auth._tag === "Pair"
          ? pair(auth.secret, auth.deviceName)
          : resume(auth.deviceId, auth.token),
    };
    return devices;
  }).pipe(Effect.provide([SecureRandom.layerWebCrypto, Digest.layerWebCrypto]));
