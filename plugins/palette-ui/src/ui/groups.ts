import type * as Html from "effect/ui/html/Html";
import type { Source } from "../api.ts";
import type { Answered } from "./message.ts";
import type { Row } from "./search.ts";

type Shown =
  | { readonly _tag: "Nothing" }
  | { readonly _tag: "Line"; readonly text: string }
  | { readonly _tag: "Rows"; readonly rows: ReadonlyArray<Row>; readonly live: boolean };

// The kit keeps the row it highlighted by its value, also when a focus restores it, so a value that is the same
// after another group answered would keep the highlight on a row below the new first one. The pin changes
// when an answer changes what is drawn, until the person moves the highlight, which keeps the row they chose.
export const valueOf = (pin: number, type: string, id: string) => `${pin}\u0000${type}\u0000${id}`;

export const pickedOf = (value: string) => {
  const [, type = "", ...id] = value.split("\u0000");
  return { type, id: id.join("\u0000") };
};

export const pieces = <Msg>(h: Html.H<Msg>, { label, marks }: Row) => {
  const cuts = marks.flatMap(([start, end]) => [start, end]);
  const bounds = [0, ...cuts, label.length];
  return bounds.slice(0, -1).flatMap((start, at) => {
    const text = label.slice(start, bounds[at + 1]);
    return text === "" ? [] : [at % 2 === 1 ? h.mark.children(text) : text];
  });
};

export interface Drawn {
  readonly sources: ReadonlyArray<Source>;
  readonly answers: Readonly<
    Record<
      string,
      { readonly search: number; readonly seq: number; readonly answer: typeof Answered.Type }
    >
  >;
  readonly search: number;
  readonly pin: number;
  readonly waited: boolean;
  readonly query: string;
}

export const groupsOf = (model: Drawn) => {
  const groups = model.sources.map((source) => {
    const held = model.answers[source.type];
    const fresh = held?.search === model.search;
    const answer = held?.answer;
    const rows = answer?._tag === "Rows" ? answer.rows : [];
    const shown: Shown =
      fresh || (held !== undefined && !model.waited)
        ? answer?._tag === "Failed"
          ? { _tag: "Line", text: answer.text }
          : rows.length === 0
            ? { _tag: "Nothing" }
            : { _tag: "Rows", rows, live: fresh }
        : model.waited
          ? { _tag: "Line", text: "Loading…" }
          : { _tag: "Nothing" };
    return { source, shown, fresh };
  });
  const items = groups.flatMap(({ source, shown }) =>
    shown._tag === "Rows" && shown.live
      ? shown.rows.map(({ id }) => {
          const value = valueOf(model.pin, source.type, id);
          return { value, label: value, group: source.type };
        })
      : [],
  );
  const lit =
    items.length === 0 ? groups.find(({ shown }) => shown._tag === "Rows")?.source.type : undefined;
  const noMatch =
    groups.every(
      ({ fresh, source }) => fresh && model.answers[source.type]?.answer._tag === "Rows",
    ) &&
    items.length === 0 &&
    model.query.trim() !== "";
  return { groups, items, lit, noMatch };
};

type Highlighted = {
  readonly type: string;
  readonly id: string;
  readonly by: "keyboard" | "pointer" | "none";
} | null;

// The state after a group answers, or null when no answer changes what the person sees: the same rows or the
// same failure of a group must not move the pin, which would give every row a new id.
export const answeredBy = (
  model: Drawn & { readonly moved: boolean; readonly highlighted: Highlighted },
  search: number,
  answers: ReadonlyArray<{ type: string; seq: number; answer: typeof Answered.Type }>,
) => {
  if (search !== model.search) return null;
  const changed = answers.filter(
    ({ type, answer }) =>
      model.answers[type]?.search !== search ||
      JSON.stringify(model.answers[type]?.answer) !== JSON.stringify(answer),
  );
  if (changed.length === 0) return null;
  const next = {
    ...model.answers,
    ...Object.fromEntries(changed.map(({ type, seq, answer }) => [type, { search, seq, answer }])),
  };
  const { highlighted } = model;
  const was = highlighted === null ? undefined : next[highlighted.type];
  const kept =
    model.moved &&
    highlighted !== null &&
    was?.search === search &&
    was.answer._tag === "Rows" &&
    was.answer.rows.some(({ id }) => id === highlighted.id);
  return {
    pin: kept ? model.pin : model.pin + 1,
    moved: kept,
    highlighted: kept ? highlighted : null,
    answers: next,
  };
};
