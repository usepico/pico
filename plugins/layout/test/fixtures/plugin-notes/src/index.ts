import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, Hooks, Plugin } from "@usepico/kernel-api";
import { ViewOp } from "@usepico/ui-api";
import { UiApi } from "@usepico/ui/api";

const Note = Schema.Struct({ id: Schema.String });

const NotesApi = Plugin.api("acme/notes", {
  actions: {
    note: Action.query({
      description:
        "Streams the note with the id it takes: one row with its text. Logs when a subscription starts and ends.",
      stream: true,
      input: Note,
      output: ViewOp,
    }),
    title: Action.query({
      description: "Answers the title of the note with the id it takes: Note and the id.",
      input: Note,
      output: Schema.String,
    }),
  },
});

export default Plugin.define(NotesApi, {
  requires: [UiApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        UiApi.hooks.views,
        (views) =>
          Effect.succeed([
            ...views,
            {
              title: "Notes",
              call: { action: NotesApi.actions.note.name, input: { id: "1" } },
              kind: "document" as const,
              label: NotesApi.actions.title.name,
            },
          ]),
        { stage: "extend" },
      );
      return {
        note: {
          run: ({ id }) =>
            Effect.as(
              Effect.acquireRelease(Effect.logInfo(`subscribed acme/notes/note ${id}`), () =>
                Effect.logInfo(`unsubscribed acme/notes/note ${id}`),
              ),
              Stream.concat(
                Stream.succeed({
                  _tag: "Snapshot" as const,
                  rows: [
                    {
                      key: "text",
                      order: "0",
                      node: {
                        t: "View" as const,
                        p: { style: { padding: 12 } },
                        c: [{ t: "Text" as const, c: [`This is note ${id}.`] }],
                      },
                    },
                  ],
                }),
                Stream.never,
              ),
            ),
        },
        title: { run: ({ id }) => Effect.succeed(`Note ${id}`) },
      };
    }),
});
