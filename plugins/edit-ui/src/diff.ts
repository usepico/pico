import type { DiffRow } from "@usepico/diff-ui/api";

export interface ParsedDiff {
  // The rows between two jumps, which are the unseen lines between two hunks.
  readonly hunks: ReadonlyArray<ReadonlyArray<DiffRow>>;
  // Set when pico/files-tools cut the diff: how many characters it kept of how many.
  readonly cut: { readonly kept: number; readonly total: number } | undefined;
}

const row = /^([ +-])(\d+)\|(.*)$/su;
const marker = /^\[diff cut: (\d+) of (\d+) characters shown\]$/u;

// A context row and a removed row carry the line of the old file, an added row the line of the new
// one. A cut diff ends in a marker after a prefix of its last row.
export const parseDiff = (diff: string): ParsedDiff | undefined => {
  if (diff === "") return { hunks: [], cut: undefined };
  const lines = diff.split("\n");
  const last = lines.at(-1)?.match(marker);
  const cut =
    last === null || last === undefined
      ? undefined
      : { kept: Number(last[1]), total: Number(last[2]) };
  if (cut !== undefined) lines.pop();
  const hunks: Array<Array<DiffRow>> = [];
  let after: number | undefined;
  for (const [index, line] of lines.entries()) {
    const found = row.exec(line);
    if (found === null) {
      if (cut !== undefined && index === lines.length - 1) break;
      return undefined;
    }
    const [, sign, number, text = ""] = found;
    const at = Number(number);
    const old = sign !== "+";
    if (hunks.length === 0 || (old && after !== undefined && at !== after)) hunks.push([]);
    hunks.at(-1)?.push({
      sign: sign as DiffRow["sign"],
      line: at,
      text: text.endsWith("\r") ? text.slice(0, -1) : text,
    });
    if (old) after = at + 1;
  }
  return { hunks, cut };
};
