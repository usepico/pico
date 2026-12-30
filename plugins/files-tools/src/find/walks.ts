import * as Clock from "effect/Clock";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import * as Duration from "effect/Duration";
import { ActionFailed } from "@usepico/kernel-api";
import { type Listing, RootFailed, walk } from "./listing.ts";

const listingLifetime = Duration.seconds(10);
const refreshAfter = Duration.seconds(3);
const idleGrace = Duration.seconds(2);
const keptFolders = 4;

interface Running {
  readonly fiber: Fiber.Fiber<Listing, ActionFailed>;
  waiters: number;
  idle: Fiber.Fiber<void> | undefined;
}

interface Held {
  readonly listing: Listing;
  readonly begun: number;
  readonly expiry: Fiber.Fiber<void>;
}

class ListFailed extends Data.TaggedError("ListFailed")<{ readonly message: string }> {}

const failureOf = (root: string, error: unknown) =>
  error instanceof RootFailed
    ? ActionFailed.failed(
        error.problem === "missing"
          ? `${root} does not exist. Give the absolute path of an existing folder.`
          : error.problem === "not-a-folder"
            ? `${root} is not a folder. Give the absolute path of a folder; to read a file use read.`
            : `${root} cannot be read: the daemon has no permission to list it.`,
      )
    : ActionFailed.failed(`cannot list ${root}: the file listing failed.`);

export const makeWalks = (home: string) =>
  Effect.gen(function* () {
    const scope = yield* Scope.Scope;
    const held = new Map<string, Held>();
    const running = new Map<string, Running>();

    const drop = (root: string) => {
      const entry = held.get(root);
      held.delete(root);
      return entry === undefined ? Effect.void : Fiber.interrupt(entry.expiry);
    };

    const keep = (root: string, listing: Listing, begun: number) =>
      Effect.gen(function* () {
        yield* drop(root);
        for (const old of [...held.keys()].slice(0, Math.max(0, held.size + 1 - keptFolders)))
          yield* drop(old);
        const age = (yield* Clock.currentTimeMillis) - begun;
        const expiry = yield* Effect.sleep(
          Duration.millis(Math.max(0, Duration.toMillis(listingLifetime) - age)),
        ).pipe(Effect.andThen(Effect.sync(() => void held.delete(root))), Effect.forkIn(scope));
        held.set(root, { listing, begun, expiry });
      });

    const start = (root: string) =>
      Effect.gen(function* () {
        let slot: Running | undefined;
        const begun = yield* Clock.currentTimeMillis;
        const fiber = yield* Effect.tryPromise({
          try: (signal) => walk(root, home, signal),
          catch: (error): RootFailed | ListFailed =>
            error instanceof RootFailed ? error : new ListFailed({ message: String(error) }),
        }).pipe(
          Effect.tapError((error) =>
            error instanceof RootFailed
              ? Effect.void
              : Effect.logWarning(`the listing of ${root} failed: ${error.message}`),
          ),
          Effect.mapError((error) => failureOf(root, error)),
          Effect.tap((listing) => keep(root, listing, begun)),
          Effect.ensuring(
            Effect.sync(() => {
              if (running.get(root) === slot) running.delete(root);
            }),
          ),
          Effect.forkIn(scope),
        );
        slot = { fiber, waiters: 0, idle: undefined };
        running.set(root, slot);
        return slot;
      });

    const leave = (root: string, slot: Running) =>
      Effect.gen(function* () {
        slot.waiters -= 1;
        if (slot.waiters > 0) return;
        slot.idle = yield* Effect.sleep(idleGrace).pipe(
          Effect.andThen(
            Effect.suspend(() => {
              if (running.get(root) === slot) running.delete(root);
              return Fiber.interrupt(slot.fiber);
            }),
          ),
          Effect.forkIn(scope),
        );
      });

    const join = (root: string, slot: Running) =>
      Effect.acquireUseRelease(
        Effect.suspend(() => {
          slot.waiters += 1;
          const idle = slot.idle;
          slot.idle = undefined;
          return idle === undefined ? Effect.void : Fiber.interrupt(idle);
        }),
        () => Fiber.join(slot.fiber),
        () => leave(root, slot),
      );

    return (root: string): Effect.Effect<Listing, ActionFailed> =>
      Effect.gen(function* () {
        const entry = held.get(root);
        if (entry !== undefined) {
          const age = (yield* Clock.currentTimeMillis) - entry.begun;
          if (age >= Duration.toMillis(refreshAfter) && !running.has(root)) yield* start(root);
          return entry.listing;
        }
        const slot = running.get(root) ?? (yield* start(root));
        return yield* join(root, slot);
      });
  });
