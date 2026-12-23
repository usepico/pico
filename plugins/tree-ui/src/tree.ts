export interface Node {
  readonly label: string;
  readonly children: ReadonlyArray<Node>;
}

interface Branch {
  readonly label: string;
  readonly children: Array<Branch>;
}

// Nests each line under the last open line of a smaller column; a line at column -1 is a root.
const nested = (lines: ReadonlyArray<{ readonly column: number; readonly label: string }>) => {
  const roots: Array<Branch> = [];
  let open: Array<{ readonly column: number; readonly branch: Branch }> = [];
  for (const { column, label } of lines) {
    const branch: Branch = { label, children: [] };
    open = open.filter((entry) => entry.column < column);
    (open.at(-1)?.branch.children ?? roots).push(branch);
    open.push({ column, branch });
  }
  return roots;
};

const item = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/u;
const task = /^\[[ xX]\]\s/u;

// A markdown list, nested by indent; any other line, or a task item, makes it no tree.
const listTree = (text: string): ReadonlyArray<Node> | undefined => {
  const lines: Array<{ readonly column: number; readonly label: string }> = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    const match = item.exec(line.trimEnd());
    const label = match?.[2];
    if (match === null || label === undefined || label === "" || task.test(label)) return undefined;
    lines.push({ column: match[1]?.length ?? 0, label });
  }
  return lines.length === 0 ? undefined : nested(lines);
};

const connector = /^([│|\s]*?)(?:[├└]─+|[|`]--)\s(.*)$/u;
const root = /^[^\s│├└|`]/u;
const guide = /^[│|\s]*$/u;
const summary = /^(?:\d+ director(?:y|ies)(?:, \d+ files?)?|\d+ files?)$/u;

// The output of the tree command, in box drawing or ASCII, or only its root and summary line when
// the root is empty; a line of neither makes it no tree.
const drawnTree = (text: string): ReadonlyArray<Node> | undefined => {
  const lines: Array<{ readonly column: number; readonly label: string }> = [];
  let drawn = false;
  let summarized = false;
  for (const line of text.split("\n")) {
    const trimmed = line.trimEnd();
    const match = connector.exec(trimmed);
    const label = match?.[2]?.trimStart();
    if (match !== null) {
      if (label === undefined || label === "") return undefined;
      lines.push({ column: match[1]?.length ?? 0, label });
      drawn = true;
    } else if (guide.test(trimmed)) continue;
    else if (lines.length > 0 && summary.test(trimmed)) summarized = true;
    else if (root.test(trimmed)) lines.push({ column: -1, label: trimmed });
    else return undefined;
  }
  return drawn || summarized ? nested(lines) : undefined;
};

export const treeOf = (text: string): ReadonlyArray<Node> | undefined =>
  listTree(text) ?? drawnTree(text);
