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
// file, an added row the line of the new one. A cut diff ends in a marker after a row that may be
// cut short, which is dropped.
export const parseDiff = (diff: string): ParsedDiff | undefined => {
  if (diff === "") return { rows: [], cut: undefined };
  const lines = diff.split("\n");
  const last = lines.at(-1)?.match(marker);
  const cut =
    last === null || last === undefined
      ? undefined
      : { kept: Number(last[1]), total: Number(last[2]) };
  if (cut !== undefined) lines.splice(-2);
  const rows: Array<DiffRow> = [];
  let after: number | undefined;
  for (const line of lines) {
    const found = row.exec(line);
    if (found === null) return undefined;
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
