const longestRun = (text: string, mark: string) =>
  Math.max(0, ...(text.match(new RegExp(`${mark}+`, "gu")) ?? []).map((run) => run.length));

const fenced = (text: string) => {
  const mark = "`".repeat(Math.max(3, longestRun(text, "`") + 1));
  return `${mark}mermaid\n${text}\n${mark}`;
};

export const repairSystem = `You fix a mermaid diagram that fails to draw. Fix syntax only: keep the diagram type and every label, value, node and edge. Answer with the whole fixed diagram in one \`\`\`mermaid fence and nothing else.

Syntax that draws:
- flowchart: quote a label that holds punctuation, as in \`A["send (retry)"]\` and \`A -->|"no (404)"| B\`. \`end\` is not a node id.
- sequenceDiagram: leave text unquoted. Write \`#\` as \`#35;\` and \`;\` as \`#59;\`, as in \`A->>B: merge #35;12\`.
- stateDiagram-v2: ids hold letters, digits and _, and the text follows a colon, as in \`wait_user: waits for the user\`.`;

export const firstAsk = (text: string, error: string) =>
  `This diagram failed to draw.\n\n${fenced(text)}\n\nRenderer error:\n${error}`;

export const askAgain = (text: string | undefined, error: string) =>
  text === undefined
    ? `The answer held no code fence.\n\nAnswer with the whole fixed diagram in one \`\`\`mermaid fence.`
    : `That still fails to draw.\n\n${fenced(text)}\n\nRenderer error:\n${error}\n\nAnswer with the whole fixed diagram in one \`\`\`mermaid fence.`;
