import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Plugin, SessionId, Sessions } from "@pico/plugin-api";

const Target = Schema.Struct({ session: SessionId });
const Refused = Schema.Struct({ refused: Schema.optionalKey(Schema.Literal(true)) });

export const Control = Plugin.api("test/control", {
  actions: {
    interrupt: Action.command({
      description: "Interrupt a session's run.",
      expose: "eager",
      input: Schema.Struct({ session: SessionId, children: Schema.optionalKey(Schema.Boolean) }),
      output: Refused,
    }),
    delete: Action.command({
      description: "Delete a session and its children.",
      expose: "eager",
      input: Target,
      output: Refused,
    }),
  },
});

export const control = (returned: (action: "interrupt" | "delete") => Effect.Effect<void>) =>
  Plugin.define(Control, {
    setup: () =>
      Effect.succeed({
        interrupt: {
          run: ({ session, children }) =>
            Sessions.interrupt(session, { children: children ?? false }).pipe(
              Effect.as({}),
              Effect.catchTag("NotDescendant", () => Effect.succeed({ refused: true as const })),
              Effect.tap(() => returned("interrupt")),
            ),
        },
        delete: {
          run: ({ session }) =>
            Sessions.delete(session).pipe(
              Effect.as({}),
              Effect.catchTag("NotDescendant", () => Effect.succeed({ refused: true as const })),
              Effect.tap(() => returned("delete")),
            ),
        },
      }),
  });
