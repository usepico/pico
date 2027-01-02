const longestRun = (text: string, mark: string) =>
  Math.max(0, ...(text.match(new RegExp(`${mark}+`, "gu")) ?? []).map((run) => run.length));

const fenced = (text: string) => {
  const mark = "`".repeat(Math.max(3, longestRun(text, "`") + 1));
  return `${mark}mermaid\n${text}\n${mark}`;
};

export const repairSystem = `You fix a mermaid diagram that fails to draw. Fix syntax only: keep the diagram type and every label, value, node and edge. Answer with the whole fixed diagram in one \`\`\`mermaid fence and nothing else.

Syntax that draws:
- flowchart: quote a label that holds punctuation, as in \`A["send (retry)"]\`, \`A -->|"no (404)"| B\` and \`C{"a|b"}\`. A node written as the word \`end\` fails: write \`endNode["end"]\` where it first appears and \`endNode\` after.
- sequenceDiagram: leave text unquoted. Write \`#\` as \`#35;\` and \`;\` as \`#59;\`, as in \`A->>B: merge #35;12\`.
- stateDiagram-v2: ids hold letters, digits and _, and the text of a state or transition follows a colon. Declare a name with spaces or hyphens as \`state "Waiting for user" as waiting_for_user\` and use the id.
- gitGraph: quote the value of a commit attribute, as in \`commit id: "fix" tag: "v1"\`.
- gantt: write a date as \`dateFormat\` says, as in \`2027-01-20\` for \`YYYY-MM-DD\`.
- radar-beta: a curve lists its numbers in braces, as in \`curve a["Team A"]{4, 3, 5}\`.
- treemap-beta: a node with children has no value, as in \`"src"\`. A leaf is \`"core": 30\`. Indent children under their parent and close every quote.

Never invent a value, name or date. When the diagram cannot draw without a different one, answer it unchanged.`;

export const firstAsk = (text: string, error: string) =>
  `This diagram failed to draw.\n\n${fenced(text)}\n\nRenderer error:\n${error}`;

export const askAgain = (text: string | undefined, error: string) =>
  text === undefined
    ? `The answer held no code fence.\n\nAnswer with the whole fixed diagram in one \`\`\`mermaid fence.`
    : `That still fails to draw.\n\n${fenced(text)}\n\nRenderer error:\n${error}\n\nAnswer with the whole fixed diagram in one \`\`\`mermaid fence.`;

export const askCutOff =
  "The answer was cut off before it ended.\n\nAnswer with the whole fixed diagram in one ```mermaid fence.";
