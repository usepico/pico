import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";

export const Asking = Schema.Struct({
  asks: Schema.Int,
  waiting: Schema.NullOr(Schema.Int),
});
export type Asking = typeof Asking.Type;

export const notAsking: Asking = { asks: 0, waiting: null };

export const nextAsk = ({ asks }: Asking): Asking => ({ asks: asks + 1, waiting: asks + 1 });

export const answered = ({ asks }: Asking): Asking => ({ asks, waiting: null });

export const AnswerShown = Mount.makeStream("pico/composer-ui/AnswerShown", { args: {} }, () =>
  Stream.make(undefined),
);
