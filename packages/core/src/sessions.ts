import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { type PluginId, Sessions } from "@pico/plugin-api";
import { InContextHook } from "./context-hooks.ts";
import type { Runs } from "./runs.ts";
import type { Store } from "./store.ts";

export const sessionsFor = (
  store: Store["Service"],
  from: PluginId,
  runs: Runs,
): Context.Context<Sessions> =>
  Context.make(
    Sessions,
    Sessions.of({
      create: (session) =>
        store.createSession(session).pipe(Effect.catchTag("SqlError", Effect.die)),
      send: (session, input) =>
        Effect.gen(function* () {
          if ((yield* InContextHook).running)
            return yield* Effect.die(
              `${from} sent an input from inside a context hook; a context hook cannot append to pico.db, so send it outside the hook`,
            );
          return yield* runs.send(session, { ...input, from });
        }).pipe(Effect.catchTag(["SqlError", "SchemaError"], Effect.die)),
      interrupt: () => Effect.die("Sessions.interrupt arrives with the recovery PR"),
      delete: (session) =>
        Effect.orDie(
          Effect.uninterruptible(
            Effect.flatMap(store.deleteSession(session), (deleted) => runs.evict(deleted)),
          ),
        ),
      exists: (session) => Effect.orDie(store.sessionExists(session)),
      cached: runs.cached,
      evict: runs.evict,
    }),
  );
