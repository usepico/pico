import * as Schema from "effect/Schema";

// How the last save of a page ended, until the user changes something there.
export const Outcome = Schema.Union([
  Schema.TaggedStruct("None", {}),
  Schema.TaggedStruct("Saving", {}),
  Schema.TaggedStruct("Refused", { message: Schema.String }),
  Schema.TaggedStruct("Unanswered", {}),
  Schema.TaggedStruct("Saved", {}),
]);
export type Outcome = typeof Outcome.Type;

export const Restart = Schema.Literals(["none", "restarting", "back"]);
export type Restart = typeof Restart.Type;

// What the bar at the bottom of the page says and offers. The page's state gives one of these, and the
// text and the buttons follow from it.
export type Bar =
  | { readonly _tag: "Clean" }
  | {
      readonly _tag: "Unsaved";
      readonly changes: number;
      readonly alsoOff: number;
      readonly alsoOn: number;
    }
  | { readonly _tag: "Saving"; readonly changes: number }
  | {
      readonly _tag: "Refused";
      readonly message: string;
      readonly changes: number;
      readonly waiting: number;
    }
  | { readonly _tag: "Unanswered"; readonly changes: number }
  | { readonly _tag: "Saved" }
  | { readonly _tag: "Waiting"; readonly changes: number }
  | { readonly _tag: "Restarting"; readonly changes: number }
  | { readonly _tag: "Back"; readonly changes: number }
  | { readonly _tag: "NotConnected"; readonly changes: number; readonly waiting: number };

export interface BarInput {
  // The unsaved changes of the page that shows, also those a search hides.
  readonly changes: number;
  readonly alsoOff: number;
  readonly alsoOn: number;
  // The changes of both pages that wait for a restart.
  readonly waiting: number;
  readonly outcome: Outcome;
  readonly restart: Restart;
  readonly connected: boolean;
}

export const barOf = (input: BarInput): Bar => {
  const { changes, outcome, restart, waiting } = input;
  if (restart === "restarting") return { _tag: "Restarting", changes };
  if (!input.connected) return { _tag: "NotConnected", changes, waiting };
  if (outcome._tag === "Saving") return { _tag: "Saving", changes };
  if (outcome._tag === "Refused")
    return { _tag: "Refused", message: outcome.message, changes, waiting };
  if (restart === "back") return { _tag: "Back", changes };
  if (changes > 0) {
    if (outcome._tag === "Unanswered") return { _tag: "Unanswered", changes };
    return { _tag: "Unsaved", changes, alsoOff: input.alsoOff, alsoOn: input.alsoOn };
  }
  if (outcome._tag === "Saved" && waiting === 0) return { _tag: "Saved" };
  if (waiting > 0) return { _tag: "Waiting", changes: waiting };
  return { _tag: "Clean" };
};

export const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

export const textOf = (bar: Bar): string => {
  switch (bar._tag) {
    case "Clean":
      return "";
    case "Unsaved":
      return [
        many(bar.changes, "unsaved change", "unsaved changes"),
        ...(bar.alsoOff > 0 ? [`${bar.alsoOff} more off`] : []),
        ...(bar.alsoOn > 0 ? [`${bar.alsoOn} more on`] : []),
      ].join(", ");
    case "Saving":
      return "Saving…";
    case "Refused":
      return bar.message;
    case "Unanswered":
      return "pico did not answer, so the save may not have happened. Check the values, and save again if a change is still marked.";
    case "Saved":
      return "Saved.";
    case "Waiting":
      return `${many(bar.changes, "change applies", "changes apply")} after a restart.`;
    case "Restarting":
      return bar.changes > 0
        ? `Restarting. ${many(bar.changes, "unsaved change stays", "unsaved changes stay")} here.`
        : "Restarting. Running sessions pick up where they were.";
    case "Back":
      return bar.changes > 0
        ? `pico is back. ${many(bar.changes, "unsaved change", "unsaved changes")}.`
        : "pico is back.";
    case "NotConnected":
      return bar.changes > 0
        ? `pico is not connected. ${many(bar.changes, "unsaved change stays", "unsaved changes stay")} here.`
        : "pico is not connected.";
  }
};

// The unsaved changes the bar can review and discard.
export const changesOf = (bar: Bar): number =>
  bar._tag === "Waiting" || !("changes" in bar) ? 0 : bar.changes;

export type Action = "save" | "restart" | "none";

// The main button of the bar, and whether it can be pressed.
export const mainOf = (
  bar: Bar,
): { readonly action: Action; readonly label: string; readonly enabled: boolean } => {
  const save = (enabled: boolean) => ({ action: "save", label: "Save", enabled }) as const;
  const restart = (enabled: boolean) =>
    ({ action: "restart", label: "Restart pico", enabled }) as const;
  switch (bar._tag) {
    case "Unsaved":
    case "Unanswered":
      return save(true);
    case "Refused":
      return bar.changes > 0 ? save(true) : bar.waiting > 0 ? restart(true) : none;
    case "Saving":
      return { action: "save", label: "Saving…", enabled: false };
    case "Waiting":
      return restart(true);
    case "Back":
      return bar.changes > 0 ? save(true) : none;
    case "Restarting":
      return { action: "restart", label: "Restarting…", enabled: false };
    case "NotConnected":
      return bar.changes > 0 ? save(false) : bar.waiting > 0 ? restart(false) : none;
    default:
      return none;
  }
};

const none = { action: "none", label: "", enabled: false } as const;
