import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import * as Duration from "effect/Duration";
import { ActionFailed } from "@usepico/kernel-api";
import { type Listing, RootFailed, walk } from "./listing.ts";

export const listingLifetime = Duration.seconds(5);
export const idleGrace = Duration.seconds(2);
const keptFolders = 4;

interface Running {
  readonly fiber: Fiber.Fiber<Listing, ActionFailed>;
  waiters: number;
  idle: Fiber.Fiber<void> | undefined;
}

interface Held {
  readonly listing: Listing;
  readonly expiry: Fiber.Fiber<void>;
}

const failureOf = (root: string, error: unknown) =>
  error instanceof RootFailed
    ? ActionFailed.failed(
        error.problem === "missing"
          ? `${root} does not exist. Give the absolute path of an existing folder.`
          : error.problem === "not-a-folder"
            ? `${root} is not a folder. Give the absolute path of a folder; to read a file use read.`
            : `${root} cannot be read: the daemon has no permission to list it.`,
      )
    : ActionFailed.failed(`cannot list ${root}: ${String(error)}`);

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

    const keep = (root: string, listing: Listing) =>
      Effect.gen(function* () {
        for (const old of [...held.keys()].slice(0, Math.max(0, held.size + 1 - keptFolders)))
          yield* drop(old);
        yield* drop(root);
        const expiry = yield* Effect.sleep(listingLifetime).pipe(
          Effect.andThen(Effect.sync(() => void held.delete(root))),
          Effect.forkIn(scope),
        );
        held.set(root, { listing, expiry });
      });

    const start = (root: string) =>
      Effect.gen(function* () {
        let slot: Running | undefined;
        const fiber = yield* Effect.tryPromise({
          try: (signal) => walk(root, home, signal),
          catch: (error) => failureOf(root, error),
        }).pipe(
          Effect.tap((listing) => keep(root, listing)),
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
      Effect.suspend(() => {
        const listing = held.get(root)?.listing;
        if (listing !== undefined) return Effect.succeed(listing);
        const slot = running.get(root);
        return slot === undefined
          ? Effect.flatMap(start(root), (started) => join(root, started))
          : join(root, slot);
      });
  });
