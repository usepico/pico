import { type Control, controlOf } from "./model/control.ts";
import { type Draft, draftOf, isChanged } from "./model/draft.ts";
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

// What the row's control shows: the user's draft, else the saved value.
export const draftFor = ({ row, control }: Entry, drafts: Readonly<Record<string, Draft>>): Draft =>
  drafts[row.key] ?? draftOf(control, row.value);

export const isChangedEntry = (entry: Entry, drafts: Readonly<Record<string, Draft>>): boolean => {
  const draft = drafts[entry.row.key];
  return draft !== undefined && isChanged(entry.control, draft, entry.row.value);
};

export const changedEntries = (
  entries: ReadonlyArray<Entry>,
  drafts: Readonly<Record<string, Draft>>,
): ReadonlyArray<Entry> => entries.filter((entry) => isChangedEntry(entry, drafts));
