export const outputLimit = 30_000;

export const keepLast = (text: string): { readonly kept: string; readonly cut: number } => {
  const from = Math.max(0, text.length - outputLimit);
  const cut = from > 0 && (text.codePointAt(from - 1) ?? 0) > 0xffff ? from + 1 : from;
  return { kept: text.slice(cut), cut };
};
export const callLimit = 4;
export const defaultTimeout = 300;
export const maxTimeout = 3600;

export const replText = {
  description: [
    "Run a TypeScript or JavaScript cell to batch independent tool calls, chain dependent ones, or filter large output down to what you need; call a tool directly for a single call.",
    "In a cell, `await tools.call(name, input)` calls a tool by its name, such as `bash`, and resolves to the tool's structured output, or rejects with an Error that says why.",
    `These calls are real and are not undone; up to ${callLimit} run at once per cell.`,
    "`await tools.search(query)` answers the tools a cell can call that match the query, eager and deferred, each with its name, description and input JSON Schema; inputs are checked against these schemas, so leave optional fields out rather than passing null.",
    `Only printed output and the value of the cell's last expression come back, keeping the last ${outputLimit} characters.`,
    "Cells run in a persistent per-session Bun kernel with top-level await, in the session's working directory.",
    "Top-level names stay defined for later cells until the kernel restarts (timeout, crash, interrupt, or `reset: true`); the first cell after such a restart lists the names it lost. A pico restart also starts a new kernel, without that list.",
    "The name `tools` is reserved. Install packages with `bun add` through bash in the session's working directory.",
  ].join(" "),
  code: "TypeScript or JavaScript to run as one cell",
  reset: "Start a new kernel before this cell, dropping every top-level name",
  timeout: `Seconds of kernel compute, from 1 to ${maxTimeout}, default ${defaultTimeout}; time a cell waits on tools.call does not count`,
  cwd: "The session's working directory, where a new kernel starts",
  session: "The session whose kernel runs the cell",
};

export const replRejected = "repl cannot run in a cell; run the code in this cell instead";

export const rejected: ReadonlyMap<string, string> = new Map([
  [
    "tool_search",
    "tool_search cannot run in a cell; use tools.search(query), which answers an array and searches eager and deferred tools",
  ],
  [
    "tool_run",
    "tool_run cannot run in a cell; call the deferred tool by its name with tools.call(name, input), which calls deferred tools too",
  ],
  ["repl", replRejected],
]);

export const replTool = "repl";

export type Ended =
  | { readonly _tag: "Ok" }
  | { readonly _tag: "Threw" }
  | { readonly _tag: "TimedOut"; readonly seconds: number }
  | { readonly _tag: "Exited"; readonly ending: string };

export interface Cell {
  readonly lost: ReadonlyArray<string> | undefined;
  readonly output: string;
  readonly cut: number;
  readonly ended: Ended;
}

const restartLine = (lost: ReadonlyArray<string>) =>
  lost.length === 0
    ? "[kernel restarted; the previous kernel had no names]"
    : `[kernel restarted; these names from the previous kernel are gone: ${lost.join(", ")}]`;

const endLine = (ended: Ended) => {
  switch (ended._tag) {
    case "Ok":
    case "Threw":
      return "";
    case "TimedOut":
      return `[timed out after ${ended.seconds}s of kernel compute; the kernel was killed and the next cell starts a new one]`;
    case "Exited":
      return `[the kernel ${ended.ending}; the next cell starts a new one]`;
  }
};

export const cellText = ({ lost, output, cut, ended }: Cell) =>
  [
    ...(lost === undefined ? [] : [restartLine(lost)]),
    ...(cut > 0 ? [`[${cut} earlier characters cut]`] : []),
    output.endsWith("\n") ? output.slice(0, -1) : output,
    endLine(ended),
    ...(ended._tag === "Ok" ? ["[ok]"] : []),
  ]
    .filter((line) => line !== "")
    .join("\n");

export const startText = (cwd: string, message: string) =>
  `could not start a kernel in ${cwd}: ${message}`;

export const goneText =
  "the session was archived or deleted while this cell waited for the cell before it, so this cell did not run";
