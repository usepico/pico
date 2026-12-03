import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Delegate, Outcome, Plugin } from "@pico/plugin-api";

const Step = Schema.Struct({
  action: Schema.String,
  input: Schema.Json,
  seconds: Schema.optionalKey(Schema.Int),
});

const Answer = Schema.Struct({ outcome: Outcome, text: Schema.String });
export type Answer = typeof Answer.Type;

export const Script = Plugin.api("test/script", {
  actions: {
    run: Action.command({
      description: "Call each step's action by name, one after another or all at once.",
      expose: "eager",
      delegates: true,
      input: Schema.Struct({
        steps: Schema.Array(Step),
        together: Schema.optionalKey(Schema.Boolean),
        limit: Schema.optionalKey(Schema.Int),
      }),
      output: Schema.Array(Answer),
    }),
  },
});

export const script = (
  heard: (answers: ReadonlyArray<Answer>) => Effect.Effect<void> = () => Effect.void,
) =>
  Plugin.define(Script, {
    setup: () =>
      Effect.succeed({
        run: {
          run: ({ steps, together }) =>
            Effect.forEach(
              steps,
              ({ action, input, seconds }) =>
                Delegate.call(
                  action,
                  input,
                  seconds === undefined ? undefined : { timeout: Duration.seconds(seconds) },
                ),
              { concurrency: together === true ? "unbounded" : 1 },
            ).pipe(Effect.tap(heard)),
          timeout: ({ limit }) => Duration.seconds(limit ?? 600),
        },
      }),
  });
