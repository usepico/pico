export const waitsFor = 10_000;
export const markedFor = 2200;
export const droppedAfter = 300;

export interface Sight {
  readonly found: boolean;
  readonly newest: number | null;
  readonly seq: number;
}

export type Outcome = "land" | "wait" | "doubt";

// What a place that points at a seq does with what the conversation shows now. doubt is a row that
// is missing although the entries that hold it are: the rows may only lag behind the entries, so it
// counts as gone after droppedAfter ms of staying so.
export const outcomeOf = ({ found, newest, seq }: Sight): Outcome => {
  if (found) return "land";
  return newest !== null && newest >= seq ? "doubt" : "wait";
};

export interface Box {
  readonly top: number;
  readonly height: number;
}

// How far to scroll so that a row stands in the middle of the view, or at its top when it is taller than
// the view, so that its start shows.
export const scrollToShow = (row: Box, view: Box): number =>
  row.height >= view.height
    ? row.top - view.top
    : row.top + row.height / 2 - (view.top + view.height / 2);
