import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { type PluginId, Sessions } from "@pico/plugin-api";
import { InContextHook } from "./context-hooks.ts";
import { unlessStopped } from "./open-run.ts";
import type { Runs } from "./runs.ts";
import type { Store } from "./store.ts";

export const sessionsFor = (
  store: Store["Service"],
  from: PluginId,
  runs: Runs,
): Context.Context<Sessions> => {
  const live = unlessStopped(store);
  return Context.make(
    Sessions,
    Sessions.of({
      create: (session) =>
        live(store.createSession(session)).pipe(Effect.catchTag("SqlError", Effect.die)),
      send: (session, input) =>
        Effect.gen(function* () {
          if ((yield* InContextHook).running)
            return yield* Effect.die(
              `${from} cannot send an input from inside a context hook: a context hook cannot append to pico.db; send it outside the hook`,
            );
          return yield* live(runs.send(session, { ...input, from }));
        }).pipe(Effect.catchTag(["SqlError", "SchemaError"], Effect.die)),
      interrupt: (session, options) =>
        runs
          .interrupt(session, { children: options?.children ?? false })
          .pipe(
            Effect.catchTag(
              ["SqlError", "SchemaError", "SessionNotFound", "CorruptEntry"],
              Effect.die,
            ),
          ),
      delete: (session) => runs.remove(session).pipe(Effect.catchTag("SqlError", Effect.die)),
      exists: (session) => Effect.orDie(store.sessionExists(session)),
      cached: runs.cached,
      evict: runs.evict,
    }),
  );
};
