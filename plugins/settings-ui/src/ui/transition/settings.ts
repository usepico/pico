import type * as Schema from "effect/Schema";
import { type Entry, entriesOf } from "../derive.ts";
import type { Rows } from "../state.ts";
import { type Draft, equal, fits, isChanged, itemAt, type Problem, read } from "../model/draft.ts";
import { matches } from "../model/search.ts";
import { sectionsOf, searchTextOf } from "../model/rows.ts";
import type { Shown } from "../shown.ts";
import { RowsState, type Model } from "../state.ts";
import { calm, settled } from "./outcome.ts";
import { without } from "../model/keyed.ts";
import { many } from "../model/bar.ts";

type Problems = Readonly<Record<string, ReadonlyArray<Problem>>>;

export const edited = (
  model: Model,
  key: string,
  draft: Draft,
  problems: ReadonlyArray<Problem>,
): Model => ({
  ...model,
  drafts: { ...model.drafts, [key]: draft },
  problems:
    problems.length === 0 ? without(model.problems, key) : { ...model.problems, [key]: problems },
  outcome: calm(model.outcome, "settings"),
});

// The rows pico lists, and the drafts that still fit them: a row that is gone takes its draft with it, and
// so does a draft that read as the value the row had when that value changed since. A draft of a key the
// save in flight sends stays until that save is answered, and no draft is judged by its control before the
// controls are known (supplied is null).
export const listed = (
  model: Model,
  rows: typeof Rows.Type,
  supplied: Readonly<Record<string, string>> | null,
): Model => {
  const fresh = entriesOf(rows, supplied ?? {});
  const before = model.rows._tag === "Listed" ? model.rows.rows : [];
  const drafts = Object.fromEntries(
    Object.entries(model.drafts).filter(([key, draft]) => {
      const entry = fresh.find(({ row }) => row.key === key);
      if (entry === undefined) return false;
      if (supplied === null || Object.hasOwn(model.sent, key)) return true;
      if (!fits(entry.control, draft)) return false;
      const was = before.find((row) => row.key === key);
      return (
        was === undefined ||
        equal(was.value, entry.row.value) ||
        isChanged(entry.control, draft, was.value)
      );
    }),
  );
  return { ...model, rows: RowsState.Listed({ rows }), drafts };
};

// The field of the first row with a problem, in the order the rows are on the page, and the model with a
// search cleared that hides that row.
const withFocusOnProblem = (next: Model, shown: Shown, problems: Problems) => {
  const order = sectionsOf(shown.entries.map((entry) => entry.row)).flatMap(
    (section) => section.rows,
  );
  const row = order.find((each) => problems[each.key] !== undefined);
  const problem = row === undefined ? undefined : problems[row.key]?.[0];
  if (row === undefined || problem === undefined) return { model: next, field: null };
  const field =
    problem.item === null
      ? row.key
      : `${row.key}#${problem.item}${problem.field === "name" ? ":name" : ""}`;
  const hidden = !matches(next.finds.settings, searchTextOf(row));
  return {
    model: hidden ? { ...next, finds: { ...next.finds, settings: "" } } : next,
    field,
  };
};

const fixText = (count: number) =>
  `Nothing was saved. ${many(count, "setting needs", "settings need")} a fix.`;

// What the changed rows send: pico's own refusal comes later, so this finds only what no control can read.
export const send = (model: Model, shown: Shown) => {
  const problems: Record<string, ReadonlyArray<Problem>> = {};
  const set: Record<string, Schema.Json> = {};
  const reset: Array<string> = [];
  const sent: Record<string, Schema.Json> = {};
  for (const { row, control } of shown.changed) {
    const draft = model.drafts[row.key];
    const got = draft === undefined ? undefined : read(control, draft);
    if (got === undefined) continue;
    if (!got.ok) {
      problems[row.key] = got.problems;
      continue;
    }
    sent[row.key] = got.value;
    if (equal(got.value, row.default)) reset.push(row.key);
    else set[row.key] = got.value;
  }
  const count = Object.keys(problems).length;
  if (count > 0)
    return {
      refused: withFocusOnProblem(
        {
          ...model,
          problems,
          review: false,
          outcome: settled(model.outcome, "settings", { _tag: "Refused", message: fixText(count) }),
        },
        shown,
        problems,
      ),
    };
  return {
    sending: {
      model: {
        ...model,
        problems: {},
        sent,
        review: false,
        outcome: settled(model.outcome, "settings", { _tag: "Saving" }),
      },
      set,
      reset,
    },
  };
};

// What pico saved: the rows show it at once, and a draft that still holds what was sent is no change.
export const saved = (model: Model, rows: typeof Rows.Type | null, shown: Shown): Model => {
  const patched =
    rows ??
    (model.rows._tag === "Listed"
      ? model.rows.rows.map((row) =>
          Object.hasOwn(model.sent, row.key) ? { ...row, value: model.sent[row.key] ?? null } : row,
        )
      : []);
  const drafts = Object.fromEntries(
    Object.entries(model.drafts).filter(([key, draft]) => {
      const entry: Entry | undefined = shown.entries.find(({ row }) => row.key === key);
      const sentValue = model.sent[key];
      if (entry === undefined || sentValue === undefined) return true;
      const got = read(entry.control, draft);
      return !(got.ok && equal(got.value, sentValue));
    }),
  );
  return {
    ...model,
    rows: RowsState.Listed({ rows: patched }),
    drafts,
    problems: {},
    sent: {},
    outcome: settled(model.outcome, "settings", { _tag: "Saved" }),
  };
};

interface Refusal {
  readonly key: string;
  readonly path: ReadonlyArray<string | number>;
  readonly message: string;
}

// Pico's problems, each at the row and the item its path names. A problem for a value the user changed since
// the save went out is dropped, and one for a key with no row is said in the bar.
export const refused = (model: Model, refusals: ReadonlyArray<Refusal>, shown: Shown) => {
  const problems: Record<string, ReadonlyArray<Problem>> = {};
  const general: Array<string> = [];
  for (const key of new Set(refusals.map((each) => each.key))) {
    const own = refusals.filter((each) => each.key === key);
    const entry = shown.entries.find(({ row }) => row.key === key);
    if (entry === undefined) {
      general.push(...own.map(({ message }) => message));
      continue;
    }
    const draft = model.drafts[key];
    const got = draft === undefined ? undefined : read(entry.control, draft);
    const sentValue = model.sent[key];
    if (
      draft === undefined ||
      got?.ok !== true ||
      sentValue === undefined ||
      !equal(got.value, sentValue)
    )
      continue;
    problems[key] = own.map(({ path, message }) => ({
      item: itemAt(draft, path),
      field: "value" as const,
      message,
    }));
  }
  const count = Object.keys(problems).length;
  const text = count > 0 ? fixText(count) : `Nothing was saved. ${general.join(" ")}`.trim();
  return withFocusOnProblem(
    {
      ...model,
      problems,
      sent: {},
      outcome: settled(
        model.outcome,
        "settings",
        count === 0 && general.length === 0 ? { _tag: "None" } : { _tag: "Refused", message: text },
      ),
    },
    shown,
    problems,
  );
};
