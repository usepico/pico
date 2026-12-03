import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { ActionName, Outcome } from "@pico/plugin-api";
import type { Registered } from "./invoke.ts";

export type ResultText = (
  action: ActionName | undefined,
  output: Schema.Json,
) => Effect.Effect<string>;

const jsonText = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

export const resultText =
  (registry: ReadonlyMap<ActionName, Registered>): ResultText =>
  (action, output) => {
    const entry = action === undefined ? undefined : registry.get(action);
    const render = entry?.handler.render;
    if (entry === undefined || render === undefined) return Effect.succeed(jsonText(output));
    return Schema.decodeEffect(entry.action.output)(output).pipe(
      Effect.flatMap((decoded) =>
        Effect.try(() => render(decoded)).pipe(
          Effect.catch((error) =>
            Effect.logWarning(`the render of ${entry.action.name} threw`, error).pipe(
              Effect.annotateLogs({ plugin: entry.action.plugin }),
              Effect.as(jsonText(output)),
            ),
          ),
        ),
      ),
      Effect.catchTag("SchemaError", () => Effect.succeed(jsonText(output))),
    );
  };

export const outcomeText = (
  text: ResultText,
  action: ActionName | undefined,
  outcome: Outcome,
): Effect.Effect<string> =>
  outcome._tag === "Success"
    ? text(action, outcome.output)
    : Effect.succeed(`${outcome.code}: ${outcome.message}`);
