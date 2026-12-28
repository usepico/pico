import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as Schema from "effect/Schema";
import type { Keychain } from "./keychain.ts";

export const keychainTimeout = Duration.seconds(10);

const HomeId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/));

const idFile = (data: string) => `${data}/keychain-id`;

const makeId = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const bytes = yield* SecureRandom.SecureRandom.use((random) => random.randomBytes(16));
  const id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const temp = `${file}.new`;
  yield* fs.remove(temp, { force: true });
  yield* Effect.scoped(
    Effect.gen(function* () {
      const opened = yield* fs.open(temp, { flag: "wx", mode: 0o600 });
      yield* opened.writeAll(new TextEncoder().encode(id));
      yield* opened.sync;
    }),
  );
  yield* fs.rename(temp, file);
  return id;
});

// The random id that tells this home's secrets from those of every other home on the machine. A damaged
// file is never replaced, because a new id would make every secret read as not set.
const homeId = (data: string): Effect.Effect<string, string> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = idFile(data);
    const text = yield* fs.readFileString(file).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.undefined,
      ),
      Effect.mapError((error) => `cannot read ${file}: ${error.reason._tag}`),
    );
    if (text === undefined)
      return yield* makeId(file).pipe(
        Effect.mapError((error) => `cannot write ${file}: ${error.reason._tag}`),
      );
    if (!Schema.is(HomeId)(text))
      return yield* Effect.fail(
        `${file} is damaged; restore it, or delete it to start over, which makes every secret of this home read as not set`,
      );
    return text;
  }).pipe(Effect.provide([BunFileSystem.layer, SecureRandom.layerWebCrypto]));

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// One key's calls, in the order they were asked. A call that the time limit gave up on still runs, so the
// next one waits for it instead of piling up behind it, and a read joins a read in flight unless a write
// was asked since.
interface Lane {
  tail: Promise<unknown>;
  read: Promise<string | null> | undefined;
}

export const openSecretStore = (data: string, keychain: Keychain) =>
  Effect.gen(function* () {
    const creating = yield* Semaphore.make(1);
    let service: string | undefined;
    const serviceName = creating.withPermits(1)(
      Effect.gen(function* () {
        if (service === undefined) service = `pico-secrets-${yield* homeId(data)}`;
        return service;
      }),
    );
    const lanes = new Map<string, Lane>();
    const laneOf = (key: string) => {
      const found = lanes.get(key);
      if (found !== undefined) return found;
      const made: Lane = { tail: Promise.resolve(), read: undefined };
      lanes.set(key, made);
      return made;
    };
    const enqueue = <A>(lane: Lane, run: () => Promise<A>): Promise<A> => {
      const next = lane.tail.then(run);
      lane.tail = next.catch(() => undefined);
      return next;
    };
    const within = <A>(
      promise: Promise<A>,
      failed: (reason: string) => string,
      unanswered: string,
      scrub: string,
    ) =>
      Effect.tryPromise({
        try: () => promise,
        catch: (error) =>
          failed(scrub === "" ? reasonOf(error) : reasonOf(error).replaceAll(scrub, "…")),
      }).pipe(
        Effect.timeoutOption(keychainTimeout),
        Effect.flatMap(
          Option.match({ onNone: () => Effect.fail(unanswered), onSome: Effect.succeed }),
        ),
      );
    return {
      read: (key: string): Effect.Effect<string | null, string> =>
        Effect.gen(function* () {
          const name = yield* serviceName;
          const lane = laneOf(key);
          if (lane.read === undefined) {
            const read = enqueue(lane, () => keychain.get(name, key));
            lane.read = read;
            void read.then(
              () => lane.read === read && (lane.read = undefined),
              () => lane.read === read && (lane.read = undefined),
            );
          }
          return yield* within(
            lane.read,
            (reason) => `the keychain could not be read: ${reason}`,
            "the keychain did not answer in 10 seconds",
            "",
          );
        }),
      write: (key: string, value: string | null): Effect.Effect<void, string> =>
        Effect.gen(function* () {
          const name = yield* serviceName;
          const lane = laneOf(key);
          lane.read = undefined;
          const written = enqueue(lane, () =>
            value === null ? keychain.delete(name, key) : keychain.set(name, key, value),
          );
          yield* within(
            written,
            (reason) => `the keychain refused the change: ${reason}`,
            "the keychain did not answer in 10 seconds, and the change may still be saved",
            value ?? "",
          );
        }),
    };
  });

export type SecretStore = Effect.Success<ReturnType<typeof openSecretStore>>;
