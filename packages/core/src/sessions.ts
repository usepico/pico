import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PluginId, Sessions } from "@pico/plugin-api";
import { Store } from "./store.ts";

// TODO: fill `from` with the calling plugin's id once the host tells the core which plugin calls.
const from = PluginId.make("pico/core");

export const sessions = Layer.effect(
  Sessions,
  Effect.map(Store, (store) =>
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
  ),
);
