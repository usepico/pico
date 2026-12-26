import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { TodoApi } from "../../plugin-todo/src/api.ts";
import { Action, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";

const AuditApi = Plugin.api("acme/audit", {
  actions: {
    log: Action.query({
      description: "List what the audit saw, oldest first.",
      output: Schema.Array(Schema.String),
    }),
    session: Action.command({
      description: "Create a transcript session, then look it up.",
      input: Schema.Struct({ id: SessionId, cwd: Schema.String }),
      output: Schema.Struct({ created: Schema.Json, found: Schema.Json }),
    }),
  },
});

export default Plugin.define(AuditApi, {
  requires: [TodoApi, TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      const log = yield* Ref.make<ReadonlyArray<string>>([]);
      yield* Hooks.on(
        TodoApi.hooks.added,
        (todo) =>
          Effect.as(
            Ref.update(log, (all) => [...all, `added ${todo.title}`]),
            todo,
          ),
        { stage: "extend" },
      );
      return {
        log: { run: () => Ref.get(log) },
        session: {
          run: ({ id, cwd }) =>
            Effect.all({
              created: Actions.call(TranscriptApi.actions.create, { id, cwd }),
              found: Actions.call(TranscriptApi.actions.session, { session: id }),
            }),
        },
      };
    }),
});
