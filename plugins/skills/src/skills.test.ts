import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { systemIn } from "@usepico/pi-providers/testing";
import {
  deferredPart,
  makeDir,
  runs,
  skill,
  stamp,
  tempDir,
  todoPlugin,
  warningsInto,
  withKernel,
  writeText,
} from "../test/skills.ts";

const header = "Skills: when a task matches one below, read its SKILL.md first and follow it.";

const part = (...lines: ReadonlyArray<string>) => [header, ...lines].join("\n");

// P holds the repository R, whose cwd is R/a; H/user is the user dir and F is the homedir.
const places = Effect.gen(function* () {
  const dir = yield* tempDir;
  const places = {
    paths: { data: `${dir}/data`, user: `${dir}/H/user`, homedir: `${dir}/F` },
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
    "lists the nearest skill of each name from cwd up to the git root, the user's skills and the homedir's .agents/skills, sorted by name with each absolute SKILL.md path, in one part before the deferred-tools part",
    () =>
      Effect.gen(function* () {
        const { paths, P, R, cwd, H, F } = yield* places;
        yield* skill(`${P}/.agents/skills`, "v", "name: v", "description: above the repository");
        yield* skill(`${R}/.agents/skills`, "x", "name: x", "description: far x");
        yield* skill(`${R}/.agents/skills`, "w", "name: w", "description: root w");
        yield* skill(`${cwd}/.agents/skills`, "x", "name: x", "description: near x");
        yield* skill(H, "y", "name: y", "description: user y");
        yield* skill(`${F}/.agents/skills`, "z", "name: z", "description: home z");
        yield* skill(`${F}/.agents/skills`, "y", "name: y", "description: home y");
        yield* writeText(`${F}/.agents/skills/README.md`, "Not a skill.");
        const { result, bodies } = yield* withKernel(paths, [todoPlugin], runs(cwd, [Effect.void]));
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
        const { paths, cwd, F } = yield* places;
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
        const { bodies } = yield* withKernel(paths, [], runs(cwd, [Effect.void]));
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
        const { paths, cwd, F } = yield* places;
        const skills = `${F}/.agents/skills`;
        yield* skill(skills, "good", "name: good", "description: works");
        yield* skill(skills, "nodesc", "name: nodesc");
        yield* skill(skills, "noname", "description: has no name");
        yield* skill(skills, "broken", "name: broken", "description: [unclosed");
        const warnings: Array<string> = [];
        const { result, bodies } = yield* withKernel(
          paths,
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
      const { paths, P } = yield* places;
      const cwd = `${P}/c`;
      yield* skill(`${P}/.agents/skills`, "v", "name: v", "description: a parent's");
      yield* skill(`${cwd}/.agents/skills`, "c", "name: c", "description: cwd's own");
      const { bodies } = yield* withKernel(paths, [], runs(cwd, [Effect.void]));
      expect(bodies.map(systemIn)).toStrictEqual([
        [part(`- c: cwd's own (${cwd}/.agents/skills/c/SKILL.md)`)],
      ]);
    }),
  );

  it.effect(
    "adds no system part while no skill exists, and lists a skill added before the next request",
    () =>
      Effect.gen(function* () {
        const { paths, cwd, H } = yield* places;
        yield* makeDir(H);
        const { bodies } = yield* withKernel(
          paths,
          [],
          runs(cwd, [skill(H, "n", "name: n", "description: new"), Effect.void]),
        );
        expect(bodies.map(systemIn)).toStrictEqual([[], [part(`- n: new (${H}/n/SKILL.md)`)]]);
      }),
  );

  it.effect(
    "sends the same part while no skill file changes, and the next request lists a skill added since and one rewritten with the same size and modification time",
    () =>
      Effect.gen(function* () {
        const { paths, cwd, F } = yield* places;
        const skills = `${F}/.agents/skills`;
        yield* skill(skills, "x", "name: x", "description: before");
        yield* stamp(`${skills}/x/SKILL.md`, 1_700_000_000);
        const { bodies } = yield* withKernel(
          paths,
          [],
          runs(cwd, [
            Effect.void,
            Effect.andThen(
              skill(skills, "n", "name: n", "description: new"),
              Effect.andThen(
                skill(skills, "x", "name: x", "description: after!"),
                stamp(`${skills}/x/SKILL.md`, 1_700_000_000),
              ),
            ),
            Effect.void,
          ]),
        );
        const [first, second, third] = bodies.map(systemIn);
        expect(second).toStrictEqual(first);
        expect(first).toStrictEqual([part(`- x: before (${skills}/x/SKILL.md)`)]);
        expect(third).toStrictEqual([
          part(`- n: new (${skills}/n/SKILL.md)`, `- x: after! (${skills}/x/SKILL.md)`),
        ]);
      }),
  );

  it.effect(
    "a skill with disable-model-invocation: true hides farther skills of its name, and one without a description is warned about and hides nothing",
    () =>
      Effect.gen(function* () {
        const { paths, R, cwd, F } = yield* places;
        yield* skill(
          `${cwd}/.agents/skills`,
          "x",
          "name: x",
          "description: near hidden x",
          "disable-model-invocation: true",
        );
        yield* skill(`${R}/.agents/skills`, "x", "name: x", "description: far x");
        yield* skill(`${cwd}/.agents/skills`, "y", "name: y", "disable-model-invocation: true");
        yield* skill(`${F}/.agents/skills`, "y", "name: y", "description: home y");
        const warnings: Array<string> = [];
        const { bodies } = yield* withKernel(paths, [], runs(cwd, [Effect.void])).pipe(
          Effect.provide(warningsInto(warnings)),
        );
        expect(bodies.map(systemIn)).toStrictEqual([
          [part(`- y: home y (${F}/.agents/skills/y/SKILL.md)`)],
        ]);
        expect(warnings).toStrictEqual([
          `skipped skill ${cwd}/.agents/skills/y/SKILL.md: missing field \`description\``,
        ]);
      }),
  );

  it.effect(
    "walks from a cwd that starts with ~/ as the same directory under the homedir and lists absolute paths",
    () =>
      Effect.gen(function* () {
        const { paths, F } = yield* places;
        yield* makeDir(`${F}/R/.git`);
        yield* skill(`${F}/R/.agents/skills`, "r", "name: r", "description: root r");
        yield* skill(`${F}/R/a/.agents/skills`, "a", "name: a", "description: cwd a");
        const { bodies } = yield* withKernel(paths, [], runs("~/R/a", [Effect.void]));
        expect(bodies.map(systemIn)).toStrictEqual([
          [
            part(
              `- a: cwd a (${F}/R/a/.agents/skills/a/SKILL.md)`,
              `- r: root r (${F}/R/.agents/skills/r/SKILL.md)`,
            ),
          ],
        ]);
      }),
  );
});
