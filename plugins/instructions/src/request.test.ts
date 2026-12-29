import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { called, resultsIn, said, systemIn } from "@usepico/pi-providers/testing";
import {
  create,
  gitInit,
  I1,
  I2,
  I3,
  makeDir,
  realPath,
  sendAndWait,
  symlink,
  tempDir,
  warningsInto,
  withInstructions,
  withMode,
  writeText,
} from "../test/instructions.ts";

const header = "Follow these files. When they conflict, a later file wins.";

const file = (path: string, text: string) => `<file path="${path}">\n${text}\n</file>`;

const block = (...files: ReadonlyArray<string>) => [header, ...files].join("\n\n");

// Home H and repository R: R/AGENTS.md, R/a/AGENTS.md, R/a/b with none, R/a/b/c/AGENTS.md below
// it, R/a/CLAUDE.md, and H/user/AGENTS.md.
const fixture = Effect.gen(function* () {
  const dir = yield* tempDir;
  const home = `${dir}/H`;
  const repo = `${dir}/R`;
  yield* gitInit(repo);
  yield* writeText(`${repo}/AGENTS.md`, "ROOT\n");
  yield* writeText(`${repo}/a/AGENTS.md`, "A\n");
  yield* makeDir(`${repo}/a/b`);
  yield* writeText(`${repo}/a/b/c/AGENTS.md`, "BELOW\n");
  yield* writeText(`${repo}/a/b/c/x.ts`, "export {};\n");
  yield* writeText(`${repo}/a/CLAUDE.md`, "CLAUDE\n");
  yield* writeText(`${home}/user/AGENTS.md`, "USER\n");
  return { dir, repo, user: `${home}/user`, userFile: `${home}/user/AGENTS.md` };
});

// The system parts of the first request of a session in cwd, on a kernel with data of its own.
const firstSystem = (setup: Parameters<typeof withInstructions>[1], cwd: string) =>
  Effect.gen(function* () {
    const { bodies } = yield* withInstructions(
      yield* tempDir,
      setup,
      [[said("好")]],
      Effect.andThen(create(cwd), sendAndWait(I1, "hi", 1)),
    );
    return systemIn(bodies[0]);
  });

describe("the instructions pico/instructions adds to each request", () => {
  it.effect(
    "adds one last system part, after the deferred tools, with the user's file and the AGENTS.md files from the git root down to cwd, each under its path, and nothing below cwd or of another name",
    () =>
      Effect.gen(function* () {
        const { repo, user, userFile } = yield* fixture;
        const cwd = `${repo}/a/b`;
        const without = yield* firstSystem({ instructions: false }, cwd);
        const system = yield* firstSystem({ user }, cwd);
        expect(without).toHaveLength(1);
        expect(without[0]).toContain("notes_list");
        expect(system).toStrictEqual([
          ...without,
          block(
            file(userFile, "USER"),
            file(`${repo}/AGENTS.md`, "ROOT"),
            file(`${repo}/a/AGENTS.md`, "A"),
          ),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "adds no system part when there is no user file and no AGENTS.md up to the git root but one with only whitespace, and one once an AGENTS.md appears",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/R/a`;
        yield* gitInit(`${dir}/R`);
        yield* makeDir(cwd);
        yield* writeText(`${dir}/R/AGENTS.md`, "\n  \n");
        const setup = { user: `${dir}/H/user` };
        const without = yield* firstSystem({ instructions: false }, cwd);
        expect(yield* firstSystem(setup, cwd)).toStrictEqual(without);
        yield* writeText(`${cwd}/AGENTS.md`, "A\n");
        expect(yield* firstSystem(setup, cwd)).toStrictEqual([
          ...without,
          block(file(`${cwd}/AGENTS.md`, "A")),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows each file as it is, trailing whitespace and blank lines included, with the closing tag on a line of its own",
    () =>
      Effect.gen(function* () {
        const { repo, user, userFile } = yield* fixture;
        yield* writeText(userFile, "Keep this exact line  \n\n");
        yield* writeText(`${repo}/AGENTS.md`, "ROOT\n  ");
        const system = yield* firstSystem({ user }, `${repo}/a`);
        expect(system.at(-1)).toBe(
          [
            header,
            `<file path="${userFile}">\nKeep this exact line  \n\n</file>`,
            `<file path="${repo}/AGENTS.md">\nROOT\n  \n</file>`,
            `<file path="${repo}/a/AGENTS.md">\nA\n</file>`,
          ].join("\n\n"),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "finds the git root as git does: past a .git that holds no repository, and at a worktree's .git file",
    () =>
      Effect.gen(function* () {
        const { dir, repo } = yield* fixture;
        const head = (inside: string) => writeText(`${inside}/.git/HEAD`, "ref: refs/heads/main\n");
        const broken = {
          empty: (inside: string) => makeDir(`${inside}/.git`),
          head: (inside: string) =>
            Effect.all([
              writeText(`${inside}/.git/HEAD`, "main\n"),
              makeDir(`${inside}/.git/objects`),
              makeDir(`${inside}/.git/refs`),
            ]),
          objects: (inside: string) => Effect.all([head(inside), makeDir(`${inside}/.git/refs`)]),
          refs: (inside: string) => Effect.all([head(inside), makeDir(`${inside}/.git/objects`)]),
          files: (inside: string) =>
            Effect.all([
              head(inside),
              writeText(`${inside}/.git/objects`, ""),
              writeText(`${inside}/.git/refs`, ""),
            ]),
        };
        for (const [name, layout] of Object.entries(broken)) {
          const inside = `${repo}/${name}`;
          yield* layout(inside);
          yield* writeText(`${inside}/AGENTS.md`, `${name}\n`);
          const nested = yield* firstSystem({}, inside);
          expect(nested.at(-1)).toBe(
            block(file(`${repo}/AGENTS.md`, "ROOT"), file(`${inside}/AGENTS.md`, name)),
          );
        }
        const tree = `${dir}/W`;
        yield* writeText(`${repo}/.git/worktrees/w/HEAD`, "ref: refs/heads/w\n");
        yield* writeText(`${repo}/.git/worktrees/w/commondir`, "../..\n");
        yield* writeText(`${tree}/.git`, `gitdir: ${repo}/.git/worktrees/w\n`);
        yield* writeText(`${tree}/AGENTS.md`, "W\n");
        yield* writeText(`${tree}/x/AGENTS.md`, "X\n");
        yield* writeText(`${dir}/AGENTS.md`, "UP\n");
        const worktree = yield* firstSystem({}, `${tree}/x`);
        expect(worktree.at(-1)).toBe(
          block(file(`${tree}/AGENTS.md`, "W"), file(`${tree}/x/AGENTS.md`, "X")),
        );
        yield* writeText(`${dir}/D/.git`, "not a gitdir\n");
        yield* writeText(`${dir}/D/AGENTS.md`, "D\n");
        const outside = yield* firstSystem({}, `${dir}/D`);
        expect(outside.at(-1)).toBe(block(file(`${dir}/D/AGENTS.md`, "D")));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "walks from the directory a symlinked cwd points at, and shows the files under their real paths",
    () =>
      Effect.gen(function* () {
        const { dir, repo } = yield* fixture;
        yield* symlink(`${repo}/a/b`, `${dir}/link`);
        const system = yield* firstSystem({}, `${dir}/link`);
        expect(system.at(-1)).toBe(
          block(file(`${repo}/AGENTS.md`, "ROOT"), file(`${repo}/a/AGENTS.md`, "A")),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("starts a cwd of `~/…` at the home pico/files-tools starts it at", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const home = `${dir}/home`;
      yield* gitInit(`${home}/project`);
      yield* writeText(`${home}/project/AGENTS.md`, "P\n");
      const system = yield* firstSystem({ homedir: home }, "~/project");
      expect(system.at(-1)).toBe(block(file(`${home}/project/AGENTS.md`, "P")));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "reads no AGENTS.md for a relative cwd, as the daemon's working directory has one",
    () =>
      Effect.gen(function* () {
        const without = yield* firstSystem({ instructions: false }, ".");
        const here = yield* realPath(".");
        expect(yield* firstSystem({}, here)).toStrictEqual([
          ...without,
          expect.stringContaining(`<file path="${here}/AGENTS.md">`),
        ]);
        expect(yield* firstSystem({}, ".")).toStrictEqual(without);
      }).pipe(Effect.scoped),
  );

  it.effect("reads only cwd's own AGENTS.md outside a git repository", () =>
    Effect.gen(function* () {
      const { dir, user, userFile } = yield* fixture;
      const cwd = `${dir}/D`;
      yield* writeText(`${cwd}/AGENTS.md`, "D\n");
      yield* writeText(`${dir}/AGENTS.md`, "UP\n");
      const system = yield* firstSystem({ user }, cwd);
      expect(system.at(-1)).toBe(block(file(userFile, "USER"), file(`${cwd}/AGENTS.md`, "D")));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "cuts project files over 32000 characters from the file nearest the git root, says how many characters it cut, and keeps the user's file whole",
    () =>
      Effect.gen(function* () {
        const { repo, user, userFile } = yield* fixture;
        const root = "h".repeat(22_000) + "t".repeat(8_000);
        const a = "a".repeat(10_000);
        const long = "u".repeat(40_000);
        yield* writeText(`${repo}/AGENTS.md`, root);
        yield* writeText(`${repo}/a/AGENTS.md`, a);
        yield* writeText(userFile, long);
        const warnings: Array<string> = [];
        const system = yield* firstSystem({ user }, `${repo}/a`).pipe(
          Effect.provide(warningsInto(warnings)),
        );
        expect(system.at(-1)).toBe(
          block(
            file(userFile, long),
            file(`${repo}/AGENTS.md`, `${"h".repeat(22_000)}\n…8000 chars truncated…`),
            file(`${repo}/a/AGENTS.md`, a),
          ),
        );
        expect(warnings).toStrictEqual([
          `loaded only 22000 of 30000 characters of '${repo}/AGENTS.md' under the 32000-character budget for project instructions`,
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "cuts the whole file nearest the git root before the next one, and keeps the project files whole at exactly 32000 characters",
    () =>
      Effect.gen(function* () {
        const { repo } = yield* fixture;
        const middle = "h".repeat(2_000) + "t".repeat(18_000);
        yield* writeText(`${repo}/AGENTS.md`, "r".repeat(5_000));
        yield* writeText(`${repo}/a/AGENTS.md`, middle);
        yield* writeText(`${repo}/a/b/AGENTS.md`, "b".repeat(30_000));
        const three = yield* firstSystem({}, `${repo}/a/b`);
        expect(three.at(-1)).toBe(
          block(
            file(`${repo}/AGENTS.md`, "…5000 chars truncated…"),
            file(`${repo}/a/AGENTS.md`, `${"h".repeat(2_000)}\n…18000 chars truncated…`),
            file(`${repo}/a/b/AGENTS.md`, "b".repeat(30_000)),
          ),
        );
        yield* writeText(`${repo}/a/AGENTS.md`, "a".repeat(27_000));
        const exact = yield* firstSystem({}, `${repo}/a`);
        expect(exact.at(-1)).toBe(
          block(
            file(`${repo}/AGENTS.md`, "r".repeat(5_000)),
            file(`${repo}/a/AGENTS.md`, "a".repeat(27_000)),
          ),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("cuts one character more rather than split a surrogate pair", () =>
    Effect.gen(function* () {
      const { repo } = yield* fixture;
      yield* writeText(`${repo}/AGENTS.md`, "x😀😀");
      yield* writeText(`${repo}/a/AGENTS.md`, "a".repeat(31_998));
      const system = yield* firstSystem({}, `${repo}/a`);
      expect(system.at(-1)).toBe(
        block(
          file(`${repo}/AGENTS.md`, "x\n…4 chars truncated…"),
          file(`${repo}/a/AGENTS.md`, "a".repeat(31_998)),
        ),
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "sends a byte-identical part while the files stay the same, and the new text on the request after a file changes",
    () =>
      Effect.gen(function* () {
        const { dir, repo, user, userFile } = yield* fixture;
        const { bodies } = yield* withInstructions(
          dir,
          { user },
          [[said("一")], [said("二")], [said("三")]],
          Effect.gen(function* () {
            yield* create(`${repo}/a/b`);
            yield* sendAndWait(I1, "one", 1);
            yield* sendAndWait(I2, "two", 2);
            yield* writeText(`${repo}/AGENTS.md`, "ROOT 2\n");
            yield* sendAndWait(I3, "three", 3);
          }),
        );
        const parts = bodies.map((body) => systemIn(body).at(-1));
        expect(parts[1]).toBe(parts[0]);
        expect(parts[2]).toBe(
          block(
            file(userFile, "USER"),
            file(`${repo}/AGENTS.md`, "ROOT 2"),
            file(`${repo}/a/AGENTS.md`, "A"),
          ),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("leaves out the AGENTS.md beside a file a tool call reads below cwd", () =>
    Effect.gen(function* () {
      const { dir, repo, user, userFile } = yield* fixture;
      const { bodies } = yield* withInstructions(
        dir,
        { user },
        [[called("call_1", "read", { path: "c/x.ts" })], [said("好")]],
        Effect.andThen(create(`${repo}/a/b`), sendAndWait(I1, "read x", 1)),
      );
      expect(resultsIn(bodies[1])).toStrictEqual([
        {
          call: "call_1",
          failed: false,
          text: expect.stringMatching(/^\[c\/x\.ts#[0-9A-F]{4}\]\n1:export \{\};$/u),
        },
      ]);
      expect(bodies.map((body) => systemIn(body).at(-1))).toStrictEqual([
        block(
          file(userFile, "USER"),
          file(`${repo}/AGENTS.md`, "ROOT"),
          file(`${repo}/a/AGENTS.md`, "A"),
        ),
        block(
          file(userFile, "USER"),
          file(`${repo}/AGENTS.md`, "ROOT"),
          file(`${repo}/a/AGENTS.md`, "A"),
        ),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "skips an AGENTS.md it cannot read, shows the rest, and logs one warning naming it over several requests",
    () =>
      Effect.gen(function* () {
        const { dir, repo, user, userFile } = yield* fixture;
        yield* withMode(`${repo}/a/AGENTS.md`, 0o000);
        const warnings: Array<string> = [];
        const { bodies } = yield* withInstructions(
          dir,
          { user },
          [[called("call_1", "read", { path: "c/x.ts" })], [said("好")]],
          Effect.andThen(create(`${repo}/a/b`), sendAndWait(I1, "hi", 1)),
        ).pipe(Effect.provide(warningsInto(warnings)));
        expect(bodies.map((body) => systemIn(body).at(-1))).toStrictEqual([
          block(file(userFile, "USER"), file(`${repo}/AGENTS.md`, "ROOT")),
          block(file(userFile, "USER"), file(`${repo}/AGENTS.md`, "ROOT")),
        ]);
        expect(warnings.filter((warning) => warning.includes("AGENTS.md"))).toStrictEqual([
          `unable to access '${repo}/a/AGENTS.md': PermissionDenied; leaving it out of the instructions`,
        ]);
      }).pipe(Effect.scoped),
  );
});
