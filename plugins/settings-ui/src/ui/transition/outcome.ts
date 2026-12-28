import type { Outcome } from "../model/bar.ts";

export const none: Outcome = { _tag: "None" };
export const saving: Outcome = { _tag: "Saving" };
export const saved: Outcome = { _tag: "Saved" };
export const refused = (message: string): Outcome => ({ _tag: "Refused", message });

// A page whose save is in flight stays so; for any other the last save is over once a change is made.
export const calm = (outcome: Outcome): Outcome => (outcome._tag === "Saving" ? outcome : none);
