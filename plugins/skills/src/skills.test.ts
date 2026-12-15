import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { systemIn } from "../test/fake-anthropic.ts";
import {
  deferredPart,
  makeDir,
  runs,
  skill,
  tempDir,
  todoPlugin,
  warningsInto,
  withKernel,
  writeText,
} from "../test/skills.ts";

const header = "Skills: when a task matches one below, read its SKILL.md first and follow it.";

const part = (...lines: ReadonlyArray<string>) => [header, ...lines].join("\n");

// P holds the repository R, whose cwd is R/a; H is the user's skills directory and F is HOME.
const places = Effect.gen(function* () {
  const dir = yield* tempDir;
  const places = {
    data: `${dir}/data`,
    P: `${dir}/P`,
    R: `${dir}/P/R`,
    cwd: `${dir}/P/R/a`,
    H: `${dir}/H/user/skills`,
    F: `${dir}/F`,
  };
  yield* makeDir(`${places.R}/.git`);
  yield* makeDir(places.cwd);
  yield* makeDir(places.F);
  return places;
});

describe("the request pico/skills sends", () => {
  it.effect(
    "lists the nearest skill of each name from cwd up to the git root, the user's skills and HOME's .agents/skills, sorted by name with each absolute SKILL.md path, in one part before the deferred-tools part",
    () =>
      Effect.gen(function* () {
        const { data, P, R, cwd, H, F } = yield* places;
        yield* skill(`${P}/.agents/skills`, "v", "name: v", "description: above the repository");
        yield* skill(`${R}/.agents/skills`, "x", "name: x", "description: far x");
        yield* skill(`${R}/.agents/skills`, "w", "name: w", "description: root w");
        yield* skill(`${cwd}/.agents/skills`, "x", "name: x", "description: near x");
        yield* skill(H, "y", "name: y", "description: user y");
        yield* skill(`${F}/.agents/skills`, "z", "name: z", "description: home z");
        yield* skill(`${F}/.agents/skills`, "y", "name: y", "description: home y");
        yield* writeText(`${F}/.agents/skills/README.md`, "Not a skill.");
        const { result, bodies } = yield* withKernel(
          data,
          { home: F, userSkills: H },
          [todoPlugin],
          runs(cwd, [Effect.void]),
        );
        expect(result).toBe(1);
        expect(bodies.map(systemIn)).toStrictEqual([
          [
            part(
              `- w: root w (${R}/.agents/skills/w/SKILL.md)`,
              `- x: near x (${cwd}/.agents/skills/x/SKILL.md)`,
              `- y: user y (${H}/y/SKILL.md)`,
              `- z: home z (${F}/.agents/skills/z/SKILL.md)`,
            ),
            deferredPart,
          ],
        ]);
      }),
  );

  it.effect(
    "leaves out a skill with disable-model-invocation: true, cuts a description at 1024 characters and puts a multi-line one on one line",
    () =>
      Effect.gen(function* () {
        const { data, cwd, F } = yield* places;
        const skills = `${F}/.agents/skills`;
        yield* skill(
          skills,
          "h",
          "name: h",
          "description: hidden",
          "disable-model-invocation: true",
        );
        yield* skill(skills, "l", "name: l", `description: ${"ab".repeat(750)}`);
        yield* skill(skills, "m", "name: m", "description: |", "  first line", "  second line");
        const { bodies } = yield* withKernel(data, { home: F }, [], runs(cwd, [Effect.void]));
        expect(bodies.map(systemIn)).toStrictEqual([
          [
            part(
              `- l: ${"ab".repeat(512)} (${skills}/l/SKILL.md)`,
              `- m: first line second line (${skills}/m/SKILL.md)`,
            ),
          ],
        ]);
      }),
  );

  it.effect(
    "leaves out a SKILL.md without a description, one without a name and one whose YAML does not parse, warning once for each file, and the run still gets its reply",
    () =>
      Effect.gen(function* () {
        const { data, cwd, F } = yield* places;
        const skills = `${F}/.agents/skills`;
        yield* skill(skills, "good", "name: good", "description: works");
        yield* skill(skills, "nodesc", "name: nodesc");
        yield* skill(skills, "noname", "description: has no name");
        yield* skill(skills, "broken", "name: broken", "description: [unclosed");
        const warnings: Array<string> = [];
        const { result, bodies } = yield* withKernel(
          data,
          { home: F },
          [],
          runs(cwd, [Effect.void, Effect.void]),
        ).pipe(Effect.provide(warningsInto(warnings)));
        expect(result).toBe(2);
        const listed = [part(`- good: works (${skills}/good/SKILL.md)`)];
        expect(bodies.map(systemIn)).toStrictEqual([listed, listed]);
        expect(warnings).toStrictEqual([
          expect.stringMatching(
            new RegExp(`^skipped skill ${skills}/broken/SKILL\\.md: invalid YAML: .+`, "u"),
          ),
          `skipped skill ${skills}/nodesc/SKILL.md: missing field \`description\``,
          `skipped skill ${skills}/noname/SKILL.md: missing field \`name\``,
        ]);
      }),
  );

  it.effect("reads only cwd's own .agents/skills when cwd is in no git repository", () =>
    Effect.gen(function* () {
      const { data, P, F } = yield* places;
      const cwd = `${P}/c`;
      yield* skill(`${P}/.agents/skills`, "v", "name: v", "description: a parent's");
      yield* skill(`${cwd}/.agents/skills`, "c", "name: c", "description: cwd's own");
      const { bodies } = yield* withKernel(data, { home: F }, [], runs(cwd, [Effect.void]));
      expect(bodies.map(systemIn)).toStrictEqual([
        [part(`- c: cwd's own (${cwd}/.agents/skills/c/SKILL.md)`)],
      ]);
    }),
  );

  it.effect("adds no system part when no skill exists", () =>
    Effect.gen(function* () {
      const { data, cwd, H, F } = yield* places;
      yield* makeDir(H);
      const { bodies } = yield* withKernel(
        data,
        { home: F, userSkills: H },
        [],
        runs(cwd, [Effect.void]),
      );
      expect(bodies.map(systemIn)).toStrictEqual([[]]);
    }),
  );

  it.effect(
    "sends the same part while no skill file changes, and the next request lists a skill added or changed since",
    () =>
      Effect.gen(function* () {
        const { data, cwd, F } = yield* places;
        const skills = `${F}/.agents/skills`;
        yield* skill(skills, "x", "name: x", "description: first");
        const { bodies } = yield* withKernel(
          data,
          { home: F },
          [],
          runs(cwd, [
            Effect.void,
            Effect.andThen(
              skill(skills, "n", "name: n", "description: new"),
              skill(skills, "x", "name: x", "description: second"),
            ),
            Effect.void,
          ]),
        );
        const [first, second, third] = bodies.map(systemIn);
        expect(second).toStrictEqual(first);
        expect(first).toStrictEqual([part(`- x: first (${skills}/x/SKILL.md)`)]);
        expect(third).toStrictEqual([
          part(`- n: new (${skills}/n/SKILL.md)`, `- x: second (${skills}/x/SKILL.md)`),
        ]);
      }),
  );
});
