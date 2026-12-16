import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { called, said } from "../test/fake-anthropic.ts";
import { notesPart, requestsOf, runIn, systemsOf, tempDir, writeText } from "../test/base.ts";
import baseFile from "./base.md" with { type: "text" };

const platform = `Platform: ${process.platform} ${process.arch}`;
const workingDirectory = (cwd: string) => `Working directory: ${cwd}`;
// pico/base sends its prompt file without the newline that ends the file.
const baseText = baseFile.slice(0, -1);
const environment = (...lines: ReadonlyArray<string>) => `\n\n# Environment\n${lines.join("\n")}`;

// H/user holds the user's AGENTS.md and one skill, so pico/instructions and pico/skills add their
// parts; P and Q are sessions' cwds.
const places = Effect.gen(function* () {
  const dir = yield* tempDir;
  const user = `${dir}/H/user`;
  yield* writeText(`${user}/AGENTS.md`, "USER\n");
  yield* writeText(
    `${user}/skills/tidy/SKILL.md`,
    ["---", "name: tidy", "description: Tidies the desk.", "---", "", "Steps."].join("\n"),
  );
  yield* writeText(`${dir}/P/x.ts`, "export {};\n");
  yield* writeText(`${dir}/Q/x.ts`, "export {};\n");
  let kernels = 0;
  const paths = () => ({ data: `${dir}/data-${++kernels}`, user, homedir: `${dir}/F` });
  return { P: `${dir}/P`, Q: `${dir}/Q`, paths };
});

describe("the system part pico/base adds to each request", () => {
  it.effect(
    "puts one part first, before the part of a plugin whose name sorts earlier in the same group, with skills, the tools list and the instructions after it: the base prompt, then the session's cwd and the platform under an Environment heading",
    () =>
      Effect.gen(function* () {
        const { P, paths } = yield* places;
        const [system] = yield* systemsOf(paths(), {}, runIn(P));
        expect(system).toStrictEqual([
          baseText + environment(workingDirectory(P), platform),
          notesPart,
          expect.stringMatching(/^Skills: .+\n- tidy: Tidies the desk\. \(/su),
          "Deferred tools (tool_search finds, tool_run calls):\n- notes (notes_list): Keeps notes.",
          expect.stringMatching(/^Follow these files\./u),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "adds the part in the before group, so a default-group handler of a plugin whose name sorts earlier sees it first",
    () =>
      Effect.gen(function* () {
        const { P, paths } = yield* places;
        const { seen } = yield* requestsOf(paths(), {}, runIn(P));
        expect(seen).toStrictEqual([
          [baseText + environment(workingDirectory(P), platform), notesPart],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts the part with base.md without the newline that ends the file, so one blank line comes before the Environment heading",
    () =>
      Effect.gen(function* () {
        const { P, paths } = yield* places;
        const [system] = yield* systemsOf(paths(), {}, runIn(P));
        const [prompt, ...rest] = String(system?.[0]).split("\n\n# Environment\n");
        expect(rest).toHaveLength(1);
        expect(`${prompt}\n`).toBe(baseFile);
        expect(prompt?.endsWith("\n")).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect("adds no part when pico/base is off", () =>
    Effect.gen(function* () {
      const { P, paths } = yield* places;
      const [system] = yield* systemsOf(paths(), "off", runIn(P));
      expect(system).toStrictEqual([
        notesPart,
        expect.stringMatching(/^Skills: .+\n- tidy: Tidies the desk\. \(/su),
        "Deferred tools (tool_search finds, tool_run calls):\n- notes (notes_list): Keeps notes.",
        expect.stringMatching(/^Follow these files\./u),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("sends the same first part to every request of a session", () =>
    Effect.gen(function* () {
      const { P, paths } = yield* places;
      const systems = yield* systemsOf(paths(), {}, runIn(P), [
        [called("call_1", "notes_list", {})],
        [said("好")],
      ]);
      expect(systems).toHaveLength(2);
      expect(systems[1]?.[0]).toBe(systems[0]?.[0]);
      expect(systems[0]?.[0]).toBe(baseText + environment(workingDirectory(P), platform));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves a line out of the environment for each setting set to false, and the heading too when both are, so sessions in any cwd get the base prompt alone",
    () =>
      Effect.gen(function* () {
        const { P, Q, paths } = yield* places;
        const first = (settings: { readonly cwd?: boolean; readonly os?: boolean }) =>
          Effect.map(systemsOf(paths(), settings, runIn(P, Q)), (systems) =>
            systems.map((system) => system[0]),
          );
        expect(yield* first({ cwd: true, os: true })).toStrictEqual([
          baseText + environment(workingDirectory(P), platform),
          baseText + environment(workingDirectory(Q), platform),
        ]);
        expect(yield* first({ cwd: false })).toStrictEqual([
          baseText + environment(platform),
          baseText + environment(platform),
        ]);
        expect(yield* first({ os: false })).toStrictEqual([
          baseText + environment(workingDirectory(P)),
          baseText + environment(workingDirectory(Q)),
        ]);
        expect(yield* first({ cwd: false, os: false })).toStrictEqual([baseText, baseText]);
      }).pipe(Effect.scoped),
  );
});
