import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import { Holding, holding } from "./holding.ts";
import { Message } from "./message.ts";
import { heldKey } from "./search.ts";

export class Run extends Command.Service<Run>()("pico/palette-ui/Run", {
  args: { query: Schema.String, type: Schema.String, id: Schema.String },
  success: Message,
}) {}

export const runs = Layer.mergeAll(
  Run.toLayer(
    Effect.gen(function* () {
      const { runs: held } = yield* Holding;
      return ({ query, type, id }) => {
        const found = held.get(heldKey(query, type, id));
        if (found === undefined)
          return Effect.succeed(Message.Ran({ opened: null, problem: null }));
        return found.item.run.pipe(
          Effect.match({
            onSuccess: (opened) => Message.Ran({ opened, problem: null }),
            onFailure: ({ message }) => Message.Ran({ opened: null, problem: message }),
          }),
          Effect.catchDefect((defect) =>
            Effect.as(
              Effect.logWarning(`could not run "${found.label}"`, defect),
              Message.Ran({ opened: null, problem: `Could not run "${found.label}".` }),
            ),
          ),
        );
      };
    }),
  ),
).pipe(Layer.provideMerge(holding));
