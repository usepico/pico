import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import { PanelId } from "@usepico/ui/client";
import { Holding, holding } from "./holding.ts";
import { Message } from "./message.ts";
import { heldKey } from "./search.ts";

export class Run extends Command.Service<Run>()("pico/palette-ui/Run", {
  args: { seq: Schema.Int, id: Schema.String, into: Schema.NullOr(PanelId) },
  success: Message,
}) {}

export const runs = Layer.mergeAll(
  Run.toLayer(
    Effect.gen(function* () {
      const { runs: held } = yield* Holding;
      return ({ seq, id, into }) => {
        const found = held.get(heldKey(seq, id));
        held.clear();
        if (found === undefined)
          return Effect.succeed(Message.Ran({ opened: null, problem: null, into }));
        return found.item.run.pipe(
          Effect.match({
            onSuccess: (opened) => Message.Ran({ opened, problem: null, into }),
            onFailure: ({ message }) => Message.Ran({ opened: null, problem: message, into }),
          }),
          Effect.catchDefect((defect) =>
            Effect.as(
              Effect.logWarning(`could not run "${found.label}"`, defect),
              Message.Ran({ opened: null, problem: `Could not run "${found.label}".`, into }),
            ),
          ),
        );
      };
    }),
  ),
).pipe(Layer.provideMerge(holding));
