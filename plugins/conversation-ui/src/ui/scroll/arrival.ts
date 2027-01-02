export const waitsFor = 10_000;
export const markedFor = 2200;

export interface Sight {
  readonly found: boolean;
  readonly through: number | null;
  readonly seq: number;
}

export type Outcome = "land" | "wait" | "drop";

// What a place that points at a seq does with what the conversation shows now. through is the newest
// seq among the entries the rows on the screen were made from: once it reaches the seq and no row lists
// it, a rows handler left it out, and no later row will.
export const outcomeOf = ({ found, through, seq }: Sight): Outcome => {
  if (found) return "land";
  return through !== null && through >= seq ? "drop" : "wait";
};

export interface Box {
  readonly top: number;
  readonly height: number;
}

type Align = "start" | undefined;

// Where a row is put in the view: by an Align, or with its top that many px above the view's top.
export type Aim = Align | { readonly offset: number };

const startBelowTop = 8;

// How far to scroll so that a row stands in the middle of the view, or at its top when it is taller than the
// view, so that its start shows; with align "start", 8 px below the top of the view whatever its height; with
// an offset, that far above the top of the view, or at the top when the row is not that tall.
export const scrollToShow = (row: Box, view: Box, aim?: Aim): number =>
  typeof aim === "object"
    ? row.top - (view.top - (aim.offset >= row.height ? 0 : aim.offset))
    : aim === "start"
      ? row.top - (view.top + startBelowTop)
      : row.height >= view.height
        ? row.top - view.top
        : row.top + row.height / 2 - (view.top + view.height / 2);

const scrollingKeys = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

// Whether a key press moves the conversation: a scrolling key whose target is not a field the person
// types in, where it moves the cursor instead.
export const scrollsWith = (key: string, target: EventTarget | null) =>
  scrollingKeys.has(key) &&
  !(target instanceof Element && target.closest("input, textarea, select, [contenteditable]"));
