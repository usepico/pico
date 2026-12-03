import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Plugin, SessionId, Sessions } from "@pico/plugin-api";

const Target = Schema.Struct({ session: SessionId });

export const Control = Plugin.api("test/control", {
  actions: {
    interrupt: Action.command({
      description: "Interrupt a session's run.",
      expose: "eager",
      input: Target,
      output: Schema.Struct({}),
    }),
    delete: Action.command({
      description: "Delete a session and its children.",
      expose: "eager",
      input: Target,
      output: Schema.Struct({}),
    }),
  },
});

export const control = (returned: (action: "interrupt" | "delete") => Effect.Effect<void>) =>
  Plugin.define(Control, {
    setup: () =>
      Effect.succeed({
        interrupt: {
          run: ({ session }) =>
            Sessions.interrupt(session).pipe(Effect.andThen(returned("interrupt")), Effect.as({})),
        },
        delete: {
          run: ({ session }) =>
            Sessions.delete(session).pipe(Effect.andThen(returned("delete")), Effect.as({})),
        },
      }),
  });
