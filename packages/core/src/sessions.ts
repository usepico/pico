import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { type PluginId, Sessions } from "@pico/plugin-api";
import type { Store } from "./store.ts";

export const sessionsFor = (store: Store["Service"], from: PluginId): Context.Context<Sessions> =>
  Context.make(
    Sessions,
    Sessions.of({
      create: (session) =>
        store.createSession(session).pipe(Effect.catchTag("SqlError", Effect.die)),
      send: (session, input) =>
        store
          .send(session, { ...input, from })
          .pipe(Effect.catchTag(["SqlError", "SchemaError"], Effect.die)),
      interrupt: () => Effect.die("Sessions.interrupt arrives with the loop PR"),
      delete: (session) => Effect.orDie(store.deleteSession(session)),
      exists: (session) => Effect.orDie(store.sessionExists(session)),
      cached: Effect.die("Sessions.cached arrives with the CachedSession PR"),
      evict: () => Effect.die("Sessions.evict arrives with the CachedSession PR"),
    }),
  );
