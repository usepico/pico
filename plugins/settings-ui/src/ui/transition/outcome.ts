import type { Page } from "../message.ts";
import type { Outcome } from "../model/bar.ts";
import type { Model } from "../state.ts";

// A page whose save is in flight stays so; for any other the last save is over once a change is made.
export const calm = (outcomes: Model["outcome"], page: Page): Model["outcome"] =>
  outcomes[page]._tag === "Saving" ? outcomes : { ...outcomes, [page]: { _tag: "None" } };

export const settled = (
  outcomes: Model["outcome"],
  page: Page,
  outcome: Outcome,
): Model["outcome"] => ({ ...outcomes, [page]: outcome });
