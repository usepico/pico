import type { Seq } from "@usepico/transcript/api";
import type { OwnEntry } from "./entry.ts";

export interface Turn {
  readonly asked: boolean;
  readonly waiting: Seq | null;
  readonly about: string | null;
}

type Deciding = Extract<OwnEntry, { readonly kind: "wait-for-user" | "input" | "run-end" }>;

export const noTurn: Turn = { asked: false, waiting: null, about: null };

// waiting is the seq of the run-end that left the session waiting for the user, or null. A
// wait-for-user entry asks; the run-end WaitingForUser after it makes the session wait; the next
// input that is not a notice answers, and no notice, run end or other entry does. about is what the
// newest wait-for-user entry since the last answer says, also while the run that wrote it is open.
export const turnAfter = (
  turn: Turn,
  entry: Deciding | { readonly kind: Exclude<OwnEntry["kind"], Deciding["kind"]> },
): Turn => {
  switch (entry.kind) {
    case "wait-for-user":
      return { ...turn, asked: true, about: entry.data.about ?? null };
    case "input":
      return entry.data.notice === true ? turn : noTurn;
    case "run-end":
      return entry.data._tag === "WaitingForUser" && turn.asked
        ? { ...turn, waiting: entry.seq }
        : turn;
    default:
      return turn;
  }
};
