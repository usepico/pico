// The system parts each first-party plugin adds to a request of a session in places' P.
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { promptText } from "@usepico/base/prompt-text";
import baseFile from "../src/base.md" with { type: "text" };
import { tempDir, writeText } from "./base.ts";

export const platform = `Platform: ${process.platform} ${process.arch}`;
export const workingDirectory = (cwd: string) => `Working directory: ${cwd}`;
export const baseText = promptText(baseFile);
export const environment = (...lines: ReadonlyArray<string>) =>
  `\n\n# Environment\n${lines.join("\n")}`;
export const skillsPart = expect.stringMatching(/^Skills: .+\n- tidy: Tidies the desk\. \(/su);
export const deferredPart =
  "Deferred tools (tool_search finds, tool_run calls):\n- notes (notes_list): Keeps notes.";
export const instructionsPart = expect.stringMatching(/^Follow these files\..*USER.*PROJECT/su);
export const workspacePart = expect.stringMatching(
  /^Workspace: pico \([0-7][0-9A-HJKMNP-TV-Z]{25}\)\nProjects: \/x$/u,
);
export const pruneRule = expect.stringMatching(/^# Ended runs\n/u);
export const ledgerRule = expect.stringMatching(/^# Ledger\n/u);
export const scratchPart = expect.stringMatching(/^# Scratch directory\n/u);

// H/user holds the user's AGENTS.md and one skill, so pico/instructions and pico/skills add their
// parts; P and Q are sessions' cwds, and P has an AGENTS.md of its own.
export const places = Effect.gen(function* () {
  const dir = yield* tempDir;
  const user = `${dir}/H/user`;
  yield* writeText(`${user}/AGENTS.md`, "USER\n");
  yield* writeText(
    `${user}/skills/tidy/SKILL.md`,
    ["---", "name: tidy", "description: Tidies the desk.", "---", "", "Steps."].join("\n"),
  );
  yield* writeText(`${dir}/P/x.ts`, "export {};\n");
  yield* writeText(`${dir}/P/AGENTS.md`, "PROJECT\n");
  yield* writeText(`${dir}/Q/x.ts`, "export {};\n");
  let kernels = 0;
  const paths = () => ({ data: `${dir}/data-${++kernels}`, user, homedir: `${dir}/F` });
  return { P: `${dir}/P`, Q: `${dir}/Q`, paths };
});
