type Sign = " " | "+" | "-";

export interface DiffRow {
  readonly sign: Sign;
  readonly line: number;
  readonly text: string;
  // The row is the first of a hunk that starts after unseen lines.
  readonly jump: boolean;
}

export interface ParsedDiff {
  readonly rows: ReadonlyArray<DiffRow>;
  // Set when pico/files-tools cut the diff: how many characters it kept of how many.
  readonly cut: { readonly kept: number; readonly total: number } | undefined;
}

const row = /^([ +-])(\d+)\|(.*)$/su;
const marker = /^\[diff cut: (\d+) of (\d+) characters shown\]$/u;

// The rows of the string pico/files-tools stores as an edit's diff, or undefined when a row does
// not read as `<sign><line>|<text>`. A context row and a removed row carry the line of the old
// file, an added row the line of the new one. A cut diff ends in a marker after the last row, which
// is dropped when it does not read as a row, because the cut fell inside its sign or number.
export const parseDiff = (diff: string): ParsedDiff | undefined => {
  if (diff === "") return { rows: [], cut: undefined };
  const lines = diff.split("\n");
  const last = lines.at(-1)?.match(marker);
  const cut =
    last === null || last === undefined
      ? undefined
      : { kept: Number(last[1]), total: Number(last[2]) };
  if (cut !== undefined) lines.pop();
  const rows: Array<DiffRow> = [];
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
    rows.push({
      sign: sign as Sign,
      line: at,
      text: text.endsWith("\r") ? text.slice(0, -1) : text,
      jump: old && after !== undefined && at !== after,
    });
    if (old) after = at + 1;
  }
  return { rows, cut };
};
