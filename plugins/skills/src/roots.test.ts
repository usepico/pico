import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { untilSleeping } from "@usepico/kernel/testing";
import { systemIn } from "@usepico/pi-providers/testing";
import { SkillsApi } from "./api.ts";
import {
  makeDir,
  runs,
  skill,
  tempDir,
  warningsInto,
  withKernel,
  writeText,
} from "../test/skills.ts";

const header = "Skills: when a task matches one below, read its SKILL.md first and follow it.";

const part = (...lines: ReadonlyArray<string>) => [header, ...lines].join("\n");

const places = Effect.gen(function* () {
  const dir = yield* tempDir;
  const cwd = `${dir}/P/R/a`;
  yield* makeDir(`${dir}/P/R/.git`);
  yield* makeDir(cwd);
  yield* makeDir(`${dir}/F`);
  return {
    dir,
    cwd,
    paths: { data: `${dir}/data`, user: `${dir}/H/user`, homedir: `${dir}/F` },
    H: `${dir}/H/user/skills`,
    F: `${dir}/F/.agents/skills`,
    R: `${dir}/P/R/.agents/skills`,
  };
});

type Roots = (folders: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>>;

const handing = (name: string, ...handlers: ReadonlyArray<Roots>) =>
  Plugin.define(Plugin.api(name as "acme/x", {}), {
    requires: [SkillsApi],
    setup: () =>
      Effect.gen(function* () {
        for (const roots of handlers)
          yield* Hooks.on(SkillsApi.hooks.roots, roots, { stage: "extend" });
      }),
  });

const bringing = (name: string, ...folders: ReadonlyArray<string>) =>
  handing(name, (roots) => Effect.succeed([...roots, ...folders]));

const withoutPlugin = (name: string) =>
  Plugin.define(Plugin.api("acme/profile", {}), {
    requires: [LoopApi],
    setup: () =>
      Hooks.on(
        LoopApi.hooks.plugins,
        (value) =>
          Effect.succeed({ ...value, plugins: value.plugins.filter((plugin) => plugin !== name) }),
        { stage: "filter" },
      ),
  });

describe("the skills a plugin brings through pico/skills/roots", () => {
  it.effect(
    "lists them after the user's own, sorted by name and then path, each plugin's skill of one name apart, and the same folder written three ways once",
    () =>
      Effect.gen(function* () {
        const { dir, cwd, paths, F } = yield* places;
        const notes = `${dir}/notes/skills`;
        const memo = `${dir}/zz-memo/skills`;
        yield* skill(notes, "take-notes", "name: take-notes", "description: notes' way");
        yield* skill(memo, "take-notes", "name: take-notes", "description: memo's way");
        yield* skill(notes, "alpha", "name: alpha", "description: first");
        yield* skill(F, "zeta", "name: zeta", "description: user zeta");
        const request = (data: string, plugins: ReadonlyArray<ReturnType<typeof bringing>>) =>
          withKernel(
            { ...paths, data: `${paths.data}-${data}` },
            plugins,
            runs(cwd, [Effect.void, Effect.void]),
          ).pipe(Effect.map(({ bodies }) => bodies.map(systemIn)));
        const expected = [
          part(
            `- alpha: first (${notes}/alpha/SKILL.md)`,
            `- take-notes: notes' way (${notes}/take-notes/SKILL.md)`,
            `- take-notes: memo's way (${memo}/take-notes/SKILL.md)`,
            `- zeta: user zeta (${F}/zeta/SKILL.md)`,
          ),
        ];
        const one = yield* request("one", [
          bringing("acme/notes", notes, `${notes}/`, `${notes}/../skills`),
          bringing("acme/memo", memo),
        ]);
        expect(one).toStrictEqual([expected, expected]);
        const reversed = yield* request("two", [
          bringing("acme/memo", memo),
          bringing("acme/notes", `${notes}/../skills`, notes),
          bringing("acme/again", notes),
        ]);
        expect(reversed).toStrictEqual([expected, expected]);
      }),
  );

  it.effect(
    "leaves out a plugin's skill whose name the user has in any of their folders, hidden or not, and lists it when the user has none",
    () =>
      Effect.gen(function* () {
        const { dir, cwd, paths, H, R } = yield* places;
        const notes = `${dir}/notes/skills`;
        yield* skill(R, "a", "name: a", "description: project a");
        yield* skill(
          H,
          "b",
          "name: b",
          "description: user b, hidden",
          "disable-model-invocation: true",
        );
        for (const name of ["a", "b", "c"])
          yield* skill(notes, name, `name: ${name}`, `description: plugin ${name}`);
        const { bodies } = yield* withKernel(
          paths,
          [bringing("acme/notes", notes)],
          runs(cwd, [Effect.void]),
        );
        expect(bodies.map(systemIn)).toStrictEqual([
          [part(`- a: project a (${R}/a/SKILL.md)`, `- c: plugin c (${notes}/c/SKILL.md)`)],
        ]);
      }),
  );

  it.effect(
    "does not list a plugin's skill with disable-model-invocation: true and lets another plugin's skill of that name through",
    () =>
      Effect.gen(function* () {
        const { dir, cwd, paths } = yield* places;
        const notes = `${dir}/notes/skills`;
        const memo = `${dir}/memo/skills`;
        yield* skill(
          notes,
          "x",
          "name: x",
          "description: hidden",
          "disable-model-invocation: true",
        );
        yield* skill(memo, "x", "name: x", "description: memo x");
        const { bodies } = yield* withKernel(
          paths,
          [bringing("acme/notes", notes), bringing("acme/memo", memo)],
          runs(cwd, [Effect.void]),
        );
        expect(bodies.map(systemIn)).toStrictEqual([[part(`- x: memo x (${memo}/x/SKILL.md)`)]]);
      }),
  );

  it.effect("lists a plugin's skills only while the plugin is on for the session", () =>
    Effect.gen(function* () {
      const { dir, cwd, paths } = yield* places;
      const notes = `${dir}/notes/skills`;
      yield* skill(notes, "x", "name: x", "description: notes x");
      const bringer = bringing("acme/notes", notes);
      const on = yield* withKernel(paths, [bringer], runs(cwd, [Effect.void]));
      const off = yield* withKernel(
        { ...paths, data: `${paths.data}-off` },
        [bringer, withoutPlugin("acme/notes")],
        runs(cwd, [Effect.void]),
      );
      expect(on.bodies.map(systemIn)).toStrictEqual([[part(`- x: notes x (${notes}/x/SKILL.md)`)]]);
      expect(off.bodies.map(systemIn)).toStrictEqual([[]]);
    }),
  );

  it.effect("lists a skill edited between two requests with its new description", () =>
    Effect.gen(function* () {
      const { dir, cwd, paths } = yield* places;
      const notes = `${dir}/notes/skills`;
      yield* skill(notes, "x", "name: x", "description: before");
      const { bodies } = yield* withKernel(
        paths,
        [bringing("acme/notes", notes)],
        runs(cwd, [skill(notes, "x", "name: x", "description: after"), Effect.void]),
      );
      expect(bodies.map(systemIn)).toStrictEqual([
        [part(`- x: before (${notes}/x/SKILL.md)`)],
        [part(`- x: after (${notes}/x/SKILL.md)`)],
      ]);
    }),
  );

  it.effect(
    "warns once, naming the plugin, about a folder that does not exist or is a file, and once about a broken SKILL.md, over two requests, and lists the other skills",
    () =>
      Effect.gen(function* () {
        const { dir, cwd, paths } = yield* places;
        const notes = `${dir}/notes/skills`;
        yield* skill(notes, "good", "name: good", "description: works");
        yield* skill(notes, "bad", "name: bad");
        yield* writeText(`${dir}/file`, "not a folder");
        const warnings: Array<string> = [];
        const { bodies } = yield* withKernel(
          paths,
          [bringing("acme/notes", `${dir}/gone`, `${dir}/file`, notes)],
          runs(cwd, [Effect.void, Effect.void]),
        ).pipe(Effect.provide(warningsInto(warnings)));
        const listed = [part(`- good: works (${notes}/good/SKILL.md)`)];
        expect(bodies.map(systemIn)).toStrictEqual([listed, listed]);
        expect(warnings.toSorted()).toStrictEqual([
          `skipped skill ${notes}/bad/SKILL.md: missing field \`description\``,
          `skipped the skills folder ${dir}/file of acme/notes: it does not exist or is not a folder`,
          `skipped the skills folder ${dir}/gone of acme/notes: it does not exist or is not a folder`,
        ]);
      }),
  );

  it.effect(
    "leaves out only the skills of a plugin whose handler fails or returns a relative path, with a warning, and sends every other skill",
    () =>
      Effect.gen(function* () {
        const { dir, cwd, paths } = yield* places;
        const memo = `${dir}/memo/skills`;
        yield* skill(memo, "m", "name: m", "description: memo m");
        yield* skill(`${dir}/rel`, "r", "name: r", "description: relative");
        const dies = `${dir}/dies/skills`;
        const both = `${dir}/both/skills`;
        yield* skill(dies, "d", "name: d", "description: dies after the list");
        yield* skill(both, "b", "name: b", "description: from the good handler");
        const warnings: Array<string> = [];
        const { bodies } = yield* withKernel(
          paths,
          [
            bringing("acme/memo", memo),
            handing("acme/fails", (roots) =>
              Effect.andThen(
                Effect.sync(() => [...roots, dies]),
                Effect.die("boom"),
              ),
            ),
            handing(
              "acme/both",
              (roots) => Effect.succeed([...roots, both]),
              () => Effect.die("boom"),
            ),
            handing("acme/relative", (roots) =>
              Effect.succeed([
                ...roots,
                `${"../".repeat(process.cwd().split("/").length - 1)}${dir.slice(1)}/rel`,
              ]),
            ),
          ],
          runs(cwd, [Effect.void]),
        ).pipe(Effect.provide(warningsInto(warnings)));
        expect(bodies.map(systemIn)).toStrictEqual([
          [
            part(
              `- b: from the good handler (${both}/b/SKILL.md)`,
              `- m: memo m (${memo}/m/SKILL.md)`,
            ),
          ],
        ]);
        expect(warnings.some((warning) => warning.includes("acme/fails"))).toBe(true);
        expect(warnings.some((warning) => warning.includes("acme/relative"))).toBe(true);
      }),
  );

  it.effect(
    "leaves out only the skills of a plugin whose handler never returns, within 5 seconds and with a warning that names it, and the request still goes out with the rest",
    () =>
      Effect.gen(function* () {
        const { dir, cwd, paths } = yield* places;
        const memo = `${dir}/memo/skills`;
        yield* skill(memo, "m", "name: m", "description: memo m");
        const hung = `${dir}/hung/skills`;
        yield* skill(hung, "h", "name: h", "description: hangs after the list");
        const warnings: Array<string> = [];
        const started = yield* Deferred.make<void>();
        const fiber = yield* Effect.forkChild(
          withKernel(
            paths,
            [
              bringing("acme/memo", memo),
              handing("acme/hangs", (roots) =>
                Effect.andThen(
                  Effect.sync(() => [...roots, hung]),
                  Effect.andThen(Deferred.succeed(started, undefined), Effect.never),
                ),
              ),
            ],
            runs(cwd, [Effect.void]),
          ).pipe(Effect.provide(warningsInto(warnings))),
        );
        const { bodies } = yield* Effect.raceFirst(
          Fiber.join(fiber),
          Effect.andThen(
            Deferred.await(started),
            Effect.andThen(
              untilSleeping(5000),
              Effect.andThen(TestClock.adjust(5000), Effect.never),
            ),
          ),
        );
        expect(bodies.map(systemIn)).toStrictEqual([[part(`- m: memo m (${memo}/m/SKILL.md)`)]]);
        expect(warnings).toStrictEqual([
          expect.stringContaining("the skills of acme/hangs are left out"),
        ]);
      }),
  );

  it.effect(
    "warns once about a missing folder a plugin hands over even when it is one of the user's own folders, over two requests, and lists the other skills",
    () =>
      Effect.gen(function* () {
        const { dir, cwd, paths, H } = yield* places;
        const notes = `${dir}/notes/skills`;
        yield* skill(notes, "good", "name: good", "description: works");
        const warnings: Array<string> = [];
        const { bodies } = yield* withKernel(
          paths,
          [bringing("acme/notes", H, notes)],
          runs(cwd, [Effect.void, Effect.void]),
        ).pipe(Effect.provide(warningsInto(warnings)));
        const listed = [part(`- good: works (${notes}/good/SKILL.md)`)];
        expect(bodies.map(systemIn)).toStrictEqual([listed, listed]);
        expect(warnings).toStrictEqual([
          `skipped the skills folder ${H} of acme/notes: it does not exist or is not a folder`,
        ]);
      }),
  );

  it.effect("refuses a Windows-style path where pico does not run on Windows, with a warning", () =>
    Effect.gen(function* () {
      const { dir, cwd, paths } = yield* places;
      const memo = `${dir}/memo/skills`;
      yield* skill(memo, "m", "name: m", "description: memo m");
      const warnings: Array<string> = [];
      const { bodies } = yield* withKernel(
        paths,
        [bringing("acme/memo", memo), bringing("acme/win", "C:/skills")],
        runs(cwd, [Effect.void]),
      ).pipe(Effect.provide(warningsInto(warnings)));
      expect(bodies.map(systemIn)).toStrictEqual([[part(`- m: memo m (${memo}/m/SKILL.md)`)]]);
      expect(warnings).toStrictEqual([expect.stringContaining("acme/win")]);
      expect(warnings[0]).toContain("pico/skills/roots");
    }),
  );
});
