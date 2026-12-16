export const ruleFor = (index: string) =>
  [
    "# Ended runs",
    "A run starts at a user message and ends at your last reply to it. When a run completes, later requests keep only the user messages and the last reply of that run and every run before it. Write each last reply so the next run can rely on it alone.",
    `Before that reply, append to ${index} one line per finding the reply leaves out: \`- <paths> — <question>? <answer>\`. Each request ends with this file's newest lines.`,
  ].join("\n");
