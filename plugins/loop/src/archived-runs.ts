import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { Hooks } from "@usepico/kernel-api";
import type { SessionId } from "@usepico/transcript/api";
import { LoopApi } from "./api.ts";

export const archivedRuns = (
  background: (effect: Effect.Effect<void, never, Hooks>) => Effect.Effect<void>,
) => {
  const detached = <A, E>(effect: Effect.Effect<A, E, Hooks>) =>
    Effect.gen(function* () {
      const done = yield* Deferred.make<A, E>();
      yield* background(
        Effect.asVoid(Effect.flatMap(Effect.exit(effect), (exit) => Deferred.done(done, exit))),
      );
      return yield* Deferred.await(done);
    });
  const hooking = new Map<SessionId, Deferred.Deferred<void>>();
  const archivedHook = (session: SessionId, archived: boolean) =>
    Effect.gen(function* () {
      const ran = yield* Deferred.make<void>();
      hooking.set(session, ran);
      return yield* detached(
        Effect.ensuring(
          Hooks.run(LoopApi.hooks.archived, { session, archived }, { plugins: "all" }),
          Effect.andThen(
            Effect.sync(() => hooking.get(session) === ran && hooking.delete(session)),
            Deferred.succeed(ran, undefined),
          ),
        ),
      );
    });
  const owed = new Set<SessionId>();
  const paid = <A, E, R>(session: SessionId, effect: Effect.Effect<A, E, R>) =>
    Effect.andThen(
      Effect.suspend(() => {
        const running = hooking.get(session);
        return running === undefined ? Effect.void : Deferred.await(running);
      }),
      Effect.andThen(
        Effect.suspend(() => (owed.delete(session) ? archivedHook(session, true) : Effect.void)),
        effect,
      ),
    );
  return { archivedHook, owed, paid };
};
