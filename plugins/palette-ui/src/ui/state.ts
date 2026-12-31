import type { Answered } from "./message.ts";
import { type Drawn, pickedOf } from "./groups.ts";

export type Hover = "untouched" | "moving" | "resting";

type Chosen = { readonly type: string; readonly id: string } | null;

export interface Core extends Drawn {
  readonly chosen: Chosen;
  readonly hover: Hover;
  readonly picked: { readonly type: string; readonly id: string; readonly seq: number } | null;
}

export type Reason = "keyboard" | "pointer" | "none";

export const opened = (core: Core): Core => ({
  ...core,
  query: "",
  search: core.search + 1,
  chosen: null,
  hover: "untouched",
  answers: {},
  waited: false,
  picked: null,
});

export const typed = (core: Core, query: string): Core => ({
  ...core,
  query,
  search: core.search + 1,
  chosen: null,
  hover: "untouched",
  waited: false,
});

// A row the person moved to keeps its value, and so the selection, while it stays drawn. Any other change of
// what is drawn gives every row a new value, so the first row is selected. An answer that draws the same
// as before changes neither, but its number is stored, because that number names the run Effect to use.
export const answered = (
  core: Core,
  search: number,
  answers: ReadonlyArray<{ type: string; seq: number; answer: typeof Answered.Type }>,
): Core => {
  if (search !== core.search) return core;
  const last = new Map(answers.map((entry) => [entry.type, entry]));
  let changed = false;
  const next = { ...core.answers };
  for (const { type, seq, answer } of last.values()) {
    const before = core.answers[type];
    if (before?.search !== search || JSON.stringify(before.answer) !== JSON.stringify(answer))
      changed = true;
    next[type] = { search, seq, answer };
  }
  if (!changed) return { ...core, answers: next };
  const { chosen } = core;
  const held = chosen === null ? undefined : next[chosen.type]?.answer;
  const kept =
    chosen !== null && held?._tag === "Rows" && held.rows.some(({ id }) => id === chosen.id);
  return {
    ...core,
    answers: next,
    pin: kept ? core.pin : core.pin + 1,
    chosen: kept ? chosen : null,
    hover: core.hover === "moving" ? "resting" : core.hover,
  };
};

// "none" is the kit's own doing, such as the first row or a focus coming back, and says nothing about what the
// person chose.
export const highlighted = (core: Core, value: string | null, reason: Reason): Core => {
  if (reason === "none") return core;
  const hover = reason === "keyboard" ? "untouched" : core.hover;
  const chosen = value === null ? null : pickedOf(value);
  return chosen?.id === core.chosen?.id && chosen?.type === core.chosen?.type
    ? hover === core.hover
      ? core
      : { ...core, hover }
    : { ...core, chosen, hover };
};

export const pointerMoved = (core: Core): Core =>
  core.hover === "moving" ? core : { ...core, hover: "moving" };

export const picked = (core: Core, type: string, id: string): Core => {
  const held = core.answers[type];
  return held?.search === core.search &&
    held.answer._tag === "Rows" &&
    held.answer.rows.some((row) => row.id === id)
    ? { ...core, picked: { type, id, seq: held.seq } }
    : core;
};
