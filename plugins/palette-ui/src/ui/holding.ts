import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import type { Item } from "../api.ts";

export class Holding extends Context.Service<
  Holding,
  {
    readonly runs: Map<
      string,
      { readonly type: string; readonly seq: number; readonly label: string; readonly item: Item }
    >;
    readonly silent: Set<string>;
    readonly answer: () => number;
  }
>()("pico/palette-ui/Holding") {}

// An answer replaces the earlier ones of its group in the list, so their rows can no longer be chosen.
export const dropOlder = (
  runs: Context.Service.Shape<typeof Holding>["runs"],
  answers: ReadonlyArray<{ readonly type: string; readonly seq: number }>,
) => {
  for (const [key, { type, seq }] of runs)
    if (answers.some((answer) => answer.type === type && answer.seq > seq)) runs.delete(key);
};

export const holding = Layer.sync(Holding, () => {
  let answers = 0;
  return { runs: new Map(), silent: new Set<string>(), answer: () => ++answers };
});
