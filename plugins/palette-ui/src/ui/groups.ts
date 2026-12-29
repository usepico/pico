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
// with each answer until the person moves the highlight, which is what keeps a choice they made.
export const valueOf = (pin: number, seq: number, type: string, id: string) =>
  `${pin}\u0000${seq}\u0000${type}\u0000${id}`;

export const pickedOf = (value: string) => {
  const [, seq = "", type = "", ...id] = value.split("\u0000");
  return { seq: Number(seq), type, id: id.join("\u0000") };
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
    return { source, shown, fresh, seq: held?.seq ?? 0 };
  });
  const items = groups.flatMap(({ source, shown, seq }) =>
    shown._tag === "Rows" && shown.live
      ? shown.rows.map(({ id }) => {
          const value = valueOf(model.pin, seq, source.type, id);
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
