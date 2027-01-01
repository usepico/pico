import * as Effect from "effect/Effect";
import type { Locator } from "playwright";
import type { Window } from "./electron.ts";
import type { scriptOn } from "./pico.ts";

type Script = Effect.Success<ReturnType<typeof scriptOn>>;

// The seq of the nth tool result in the session: the entry that the steps row of that call holds.
export const toolResultSeq = (script: Script, session: string, nth: number) =>
  Effect.gen(function* () {
    const { entries } = (yield* script("pico/transcript/read", { session, limit: 1000 })) as {
      readonly entries: ReadonlyArray<{ readonly kind: string; readonly seq: number }>;
    };
    const seq = entries.filter(({ kind }) => kind === "tool-result")[nth]?.seq;
    return seq ?? (yield* Effect.die(`the session has no tool result number ${nth}`));
  });

// The steps row of a conversation that holds the entry at this seq.
export const stepsRowWith = ({ page }: Window, seq: number): Locator =>
  page
    .getByTestId("conversation-ui/row")
    .and(page.locator(`[data-type="pico/conversation-ui/steps"][data-seqs~="${seq}"]`));
