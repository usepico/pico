export const endedRunsRule = [
  "# Ended runs",
  "A run starts at a user message and ends at your last reply to it. When a run completes, later requests keep only the user messages and the last reply of that run and every run before it; its tool calls and their results are gone. Write each last reply so the next run can rely on it, or keep what that run needs somewhere that lasts.",
].join("\n");
