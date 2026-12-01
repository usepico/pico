import * as SqliteClient from "@effect/sql-sqlite-bun/SqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Migrator from "effect/sql/Migrator";
import type * as SqlError from "effect/sql/SqlError";
import { PluginId, Sessions, Transcript } from "@pico/plugin-api";
import type { DatabaseTooNew } from "./migrate.ts";
import { make } from "./store.ts";

// TODO: fill `from` with the calling plugin's id once the host tells the core which plugin calls.
const from = PluginId.make("pico/core");

export const layer = (options: {
  readonly database: string;
}): Layer.Layer<
  Sessions | Transcript,
  DatabaseTooNew | SqlError.SqlError | Migrator.MigrationError
> =>
  Layer.effectContext(
    Effect.map(make, (store) =>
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
      ).pipe(
        Context.add(
          Transcript,
          Transcript.of({
            read: (session, options) => Effect.orDie(store.read(session, options)),
            follow: () => Effect.die("Transcript.follow arrives with the follow PR"),
          }),
        ),
      ),
    ),
  ).pipe(Layer.provide(SqliteClient.layer({ filename: options.database, disableWAL: true })));
