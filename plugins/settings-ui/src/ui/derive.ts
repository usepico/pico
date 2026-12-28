import { type Control, controlOf } from "./model/control.ts";
import { type Draft, draftOf, fits, isChanged } from "./model/draft.ts";
import type { Row } from "./model/rows.ts";

// A setting's row with the control its schema asks for.
export interface Entry {
  readonly row: Row;
  readonly control: Control;
}

export const entriesOf = (
  rows: ReadonlyArray<Row>,
  supplied: Readonly<Record<string, string>>,
): ReadonlyArray<Entry> => rows.map((row) => ({ row, control: controlOf(row.schema, supplied) }));

// The user's draft of a row when the row's present control can show it. A draft typed for another control,
// such as the JSON field before the plugin that draws the type was on, is absent until that control is back.
const heldDraft = (
  { row, control }: Entry,
  drafts: Readonly<Record<string, Draft>>,
): Draft | undefined => {
  const draft = drafts[row.key];
  return draft !== undefined && fits(control, draft) ? draft : undefined;
};

// What the row's control shows: the user's draft, else the saved value.
export const draftFor = (entry: Entry, drafts: Readonly<Record<string, Draft>>): Draft =>
  heldDraft(entry, drafts) ?? draftOf(entry.control, entry.row.value);

export const isChangedEntry = (entry: Entry, drafts: Readonly<Record<string, Draft>>): boolean => {
  const draft = heldDraft(entry, drafts);
  return draft !== undefined && isChanged(entry.control, draft, entry.row.value);
};

export const changedEntries = (
  entries: ReadonlyArray<Entry>,
  drafts: Readonly<Record<string, Draft>>,
): ReadonlyArray<Entry> => entries.filter((entry) => isChangedEntry(entry, drafts));
