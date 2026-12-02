import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const repo = join(import.meta.dirname, "..");
const levers = ["mutate.ts", "mutate-runner.ts", "mutate-catchers.ts", "mutate-changed.ts"];
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const git = (root: string, ...args: ReadonlyArray<string>): string => {
  const result = spawnSync(
    "git",
    [
      "-c",
      "user.name=Demo",
      "-c",
      "user.email=demo@example.com",
      "-c",
      "commit.gpgsign=false",
    ].concat(args),
    { cwd: root, encoding: "utf8" },
  );
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
};

const commit = (root: string, files: Readonly<Record<string, string>>): string => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  git(root, "add", "-A");
  git(root, "commit", "-qm", "change", "--no-verify");
  return git(root, "rev-parse", "HEAD");
};

// A repo with the mutate levers as they are in this checkout, so a run there runs this code.
const fixture = (files: Readonly<Record<string, string>>) => {
  const root = mkdtempSync(join(tmpdir(), "mutate-cli-"));
  roots.push(root);
  mkdirSync(join(root, "scripts"));
  for (const lever of levers)
    copyFileSync(join(repo, "scripts", lever), join(root, "scripts", lever));
  symlinkSync(join(repo, "node_modules"), join(root, "node_modules"));
  git(root, "init", "-q");
  const base = commit(root, {
    ".gitignore": "node_modules\n",
    "package.json": '{ "type": "module", "scripts": { "test:all": "bun --bun run vitest run" } }\n',
    ...files,
  });
  return { root, base };
};

const mutate = (root: string, ...args: ReadonlyArray<string>) => {
  const result = spawnSync(process.execPath, ["scripts/mutate.ts", ...args], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1" },
  });
  return { code: result.status, stdout: result.stdout.split("\n"), stderr: result.stderr };
};

const greet = "export const greet = (name: string) => `hello ${name}`;\n";
const shout = `${greet}export const shout = (name: string) => greet(name).toUpperCase();\n`;
const greetTest = `import { expect, it } from "vitest";
import { greet, shout } from "./greet.ts";
it("greets by name", () => expect(greet("ana")).toBe("hello ana"));
it("shouts", () => expect(shout("ana")).toBe("HELLO ANA"));
`;
const catalog = (entries: ReadonlyArray<string>) => `export default [${entries.join(",")}];\n`;
const mutant = (id: string, find: string, replace: string, title: string) =>
  `{ id: ${JSON.stringify(id)}, file: "scripts/greet.ts", find: ${JSON.stringify(find)}, replace: ${JSON.stringify(replace)}, catcher: { test: "scripts/greet.test.ts", title: ${JSON.stringify(title)} } }`;

describe("bun run mutate --changed", () => {
  it("fails naming a file whose code changed when its only mutant is unchanged since base, and leaves out a renamed file and a comment edit beside code", () => {
    const { root, base } = fixture({
      "scripts/greet.ts": greet,
      "scripts/greet.test.ts": greetTest,
      "scripts/wave.ts": "export const wave = (name: string) => `bye ${name}`;\n",
      "scripts/note.ts": '// greets\nexport const note = "hi";\n',
      "scripts/mutants/greet.ts": catalog([
        mutant("greet drops the name", "hello ${name}", "hello", "greets by name"),
      ]),
    });
    git(root, "mv", "scripts/wave.ts", "scripts/farewell.ts");
    commit(root, {
      "scripts/greet.ts": shout,
      "scripts/note.ts": '// greets everyone\nexport const note = "hi";\n',
    });
    expect(mutate(root, "--changed", base)).toStrictEqual({
      code: 1,
      stdout: [
        `mutate --changed ${base}: 1 changed source files, 0 added or changed mutants`,
        "scripts/greet.ts",
        "  no added or changed mutant",
        "",
      ],
      stderr: expect.stringMatching(
        /^mutate --changed: 1 source files gained code that no added or changed mutant points at:\n {2}scripts\/greet.ts\nAdd a mutant /u,
      ),
    });
  });

  it("runs the mutant added for a changed file, beside a catalog new at head, and passes when its catcher catches it", () => {
    const { root, base } = fixture({
      "scripts/greet.ts": greet,
      "scripts/greet.test.ts": greetTest,
      "scripts/mutants/greet.ts": catalog([]),
    });
    commit(root, {
      "scripts/greet.ts": shout,
      "scripts/mutants/greet.ts": catalog([
        mutant("shout keeps the case", "toUpperCase()", "toLowerCase()", "shouts"),
      ]),
      "scripts/mutants/wave.ts": catalog([]),
    });
    expect(mutate(root, "--changed", base)).toStrictEqual({
      code: 0,
      stdout: [
        `mutate --changed ${base}: 1 changed source files, 1 added or changed mutants`,
        "scripts/greet.ts",
        "  shout keeps the case",
        expect.stringMatching(/^baseline scripts: 1 of 1 catchers pass/u),
        expect.stringMatching(/^caught {3}shout keeps the case {2}\(1 failed: shouts/u),
        expect.stringMatching(/^scripts: 1 mutants, 1 caught, 0 survived, 0 errors/u),
        expect.stringMatching(/^total: 1 mutants/u),
        "all 1 mutants caught",
        "",
      ],
      stderr: "",
    });
  }, 30_000);

  it("compares against the commit where HEAD left the base, so changes made on the base since then are not the PR's", () => {
    const { root, base } = fixture({
      "scripts/greet.ts": shout,
      "scripts/mutants/greet.ts": catalog([]),
    });
    const head = commit(root, { "docs/greet.md": "# Greet\n" });
    git(root, "checkout", "-q", "--detach", base);
    const moved = commit(root, { "scripts/greet.ts": greet });
    git(root, "checkout", "-q", "--detach", head);
    expect(mutate(root, "--changed", moved)).toStrictEqual({
      code: 0,
      stdout: [
        "mutate --changed: no source file gained code and no mutant was added or changed, so there is nothing to check",
        "",
      ],
      stderr: "",
    });
  });

  it("takes no area, --only or --check beside --changed", () => {
    const { root, base } = fixture({ "scripts/mutants/greet.ts": catalog([]) });
    for (const extra of [["scripts"], ["--only", "greet"], ["--check"]])
      expect(mutate(root, "--changed", base, ...extra)).toStrictEqual({
        code: 2,
        stdout: [""],
        stderr: expect.stringMatching(/^usage: .*--changed <base>\n$/u),
      });
  });

  it("exits 2 with git's error when the base names no commit", () => {
    const { root } = fixture({ "scripts/mutants/greet.ts": catalog([]) });
    expect(mutate(root, "--changed", "no-such-base")).toStrictEqual({
      code: 2,
      stdout: [""],
      stderr: expect.stringMatching(/^mutate: git .* failed: fatal: .*no-such-base/u),
    });
  });
});
