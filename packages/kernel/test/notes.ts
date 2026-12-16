import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, type ActionFailed, Plugin } from "@usepico/kernel-api";

export interface Db {
  readonly notes: ReadonlyArray<string>;
}

export const NotesApi = Plugin.api("acme/notes", {
  actions: {
    list: Action.query({
      description: "List the notes.",
      output: Schema.Array(Schema.String),
    }),
  },
});

export const notes = (migrate: Effect.Effect<Db, ActionFailed>) =>
  Plugin.define(NotesApi, {
    setup: () =>
      Effect.gen(function* () {
        const ready = yield* Deferred.make<Db, ActionFailed>();
        yield* Effect.forkScoped(Deferred.into(migrate, ready));
        return {
          list: {
            run: () =>
              Effect.gen(function* () {
                const db = yield* Deferred.await(ready);
                return db.notes;
              }),
          },
        };
      }),
  });
