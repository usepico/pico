import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";
import { SessionId } from "@usepico/transcript/api";

export const Asking = Schema.Struct({
  asks: Schema.Int,
  waiting: Schema.NullOr(Schema.Struct({ ask: Schema.Int, session: SessionId })),
});
export type Asking = typeof Asking.Type;

export const notAsking: Asking = { asks: 0, waiting: null };

export const nextAsk = ({ asks }: Asking, session: SessionId): Asking => ({
  asks: asks + 1,
  waiting: { ask: asks + 1, session },
});

export const waitingIn = ({ waiting }: Asking, session: SessionId): number | null =>
  waiting?.session === session ? waiting.ask : null;

export const answered = ({ asks }: Asking): Asking => ({ asks, waiting: null });

export const AnswerShown = Mount.makeStream("pico/composer-ui/AnswerShown", { args: {} }, () =>
  Stream.make(undefined),
);
