import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";

const repo = join(import.meta.dirname, "..");
const levers = [
  "mutate.ts",
  "mutate-runner.ts",
  "mutate-catchers.ts",
  "mutate-changed.ts",
  "mutate-shard.ts",
];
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

const vitestCaches = [".vite", ".vitest-cache"];

const modulesWithOwnCaches = (): string => {
  const modules = mkdtempSync(join(tmpdir(), "mutate-cli-modules-"));
  roots.push(modules);
  for (const name of readdirSync(join(repo, "node_modules")))
    if (!vitestCaches.includes(name))
      symlinkSync(join(repo, "node_modules", name), join(modules, name));
  for (const cache of vitestCaches) {
    mkdirSync(join(modules, cache));
    writeFileSync(join(modules, cache, "outer"), `outer ${cache}`);
  }
  return modules;
};

const cacheFiles = (modules: string): Readonly<Record<string, string>> =>
  Object.fromEntries(
    vitestCaches.flatMap((cache) =>
      readdirSync(join(modules, cache), { recursive: true, withFileTypes: true }).map((entry) => {
        const path = join(entry.parentPath, entry.name);
        return [relative(modules, path), entry.isFile() ? readFileSync(path, "utf8") : "directory"];
      }),
    ),
  );

// A repo with the mutate levers as they are in this checkout, so a run there runs this code.
const fixture = (files: Readonly<Record<string, string>>, modules = join(repo, "node_modules")) => {
  const root = mkdtempSync(join(tmpdir(), "mutate-cli-"));
  roots.push(root);
  mkdirSync(join(root, "scripts"));
  for (const lever of levers)
    copyFileSync(join(repo, "scripts", lever), join(root, "scripts", lever));
  symlinkSync(modules, join(root, "node_modules"));
  git(root, "init", "-q");
  const base = commit(root, {
    ".gitignore": "node_modules\n",
    // Off: a run without the repo's lockfile clears the outer run's fs module cache in node_modules, and adds its results there.
    "package.json":
      '{ "type": "module", "scripts": { "test:all": "bun --bun run vitest run --no-fsModuleCache --no-cache" } }\n',
    ...files,
  });
  return { root, base };
};

const mutate = (root: string, ...args: ReadonlyArray<string>) => {
  const scratch = mkdtempSync(join(tmpdir(), "mutate-cli-tmp-"));
  roots.push(scratch);
  const result = spawnSync(process.execPath, ["scripts/mutate.ts", ...args], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1", TMPDIR: scratch },
  });
  return {
    code: result.status,
    stdout: result.stdout.split("\n"),
    stderr: result.stderr,
    left: readdirSync(scratch),
  };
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
const pluginMutant = (id: string, find: string, replace: string, title: string) =>
  `{ id: ${JSON.stringify(id)}, file: "plugins/demo/src/greet.ts", find: ${JSON.stringify(find)}, replace: ${JSON.stringify(replace)}, catcher: { test: "plugins/demo/src/greet.test.ts", title: ${JSON.stringify(title)} } }`;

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
      left: [],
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
      left: [],
    });
  }, 30_000);

  it("runs the mutant added for a changed file of an app, from the app's catalog", () => {
    const appMutant = (id: string, find: string, replace: string, title: string) =>
      `{ id: ${JSON.stringify(id)}, file: "apps/demo/src/greet.ts", find: ${JSON.stringify(find)}, replace: ${JSON.stringify(replace)}, catcher: { test: "apps/demo/src/greet.test.ts", title: ${JSON.stringify(title)} } }`;
    const { root, base } = fixture({
      "apps/demo/src/greet.ts": greet,
      "apps/demo/src/greet.test.ts": greetTest,
    });
    commit(root, {
      "apps/demo/src/greet.ts": shout,
      "apps/demo/test/mutants/greet.ts": catalog([
        appMutant("shout keeps the case", "toUpperCase()", "toLowerCase()", "shouts"),
      ]),
    });
    expect(mutate(root, "--changed", base)).toStrictEqual({
      code: 0,
      stdout: [
        `mutate --changed ${base}: 1 changed source files, 1 added or changed mutants`,
        "apps/demo/src/greet.ts",
        "  shout keeps the case",
        expect.stringMatching(/^baseline demo: 1 of 1 catchers pass/u),
        expect.stringMatching(/^caught {3}shout keeps the case {2}\(1 failed: shouts/u),
        expect.stringMatching(/^demo: 1 mutants, 1 caught, 0 survived, 0 errors/u),
        expect.stringMatching(/^total: 1 mutants/u),
        "all 1 mutants caught",
        "",
      ],
      stderr: "",
      left: [],
    });
  }, 30_000);

  it("runs the mutant added for a changed file of a plugin, from the plugin's catalog, under the area plugin-<dir>", () => {
    const { root, base } = fixture({
      "plugins/demo/src/greet.ts": greet,
      "plugins/demo/src/greet.test.ts": greetTest,
    });
    commit(root, {
      "plugins/demo/src/greet.ts": shout,
      "plugins/demo/test/mutants/greet.ts": catalog([
        pluginMutant("shout keeps the case", "toUpperCase()", "toLowerCase()", "shouts"),
      ]),
    });
    expect(mutate(root, "--changed", base)).toStrictEqual({
      code: 0,
      stdout: [
        `mutate --changed ${base}: 1 changed source files, 1 added or changed mutants`,
        "plugins/demo/src/greet.ts",
        "  shout keeps the case",
        expect.stringMatching(/^baseline plugin-demo: 1 of 1 catchers pass/u),
        expect.stringMatching(/^caught {3}shout keeps the case {2}\(1 failed: shouts/u),
        expect.stringMatching(/^plugin-demo: 1 mutants, 1 caught, 0 survived, 0 errors/u),
        expect.stringMatching(/^total: 1 mutants/u),
        "all 1 mutants caught",
        "",
      ],
      stderr: "",
      left: [],
    });
  }, 30_000);

  it("runs vitest without writing to the vitest caches in the node_modules it links", () => {
    const modules = modulesWithOwnCaches();
    const { root, base } = fixture(
      {
        "scripts/greet.ts": greet,
        "scripts/greet.test.ts": greetTest,
        "scripts/mutants/greet.ts": catalog([]),
      },
      modules,
    );
    commit(root, {
      "scripts/greet.ts": shout,
      "scripts/mutants/greet.ts": catalog([
        mutant("shout keeps the case", "toUpperCase()", "toLowerCase()", "shouts"),
      ]),
    });
    const { code, stdout } = mutate(root, "--changed", base);
    expect([code, stdout.at(-2), cacheFiles(modules)]).toStrictEqual([
      0,
      "all 1 mutants caught",
      { ".vite/outer": "outer .vite", ".vitest-cache/outer": "outer .vitest-cache" },
    ]);
  }, 30_000);

  it("names each source file that gained code whatever git would quote in its name, content git calls binary among them, and reads a catalog so named at base", () => {
    // In git's byte order, the order its diff lists them in.
    const odd = [
      "scripts/a b.ts",
      "scripts/café.ts",
      "scripts/new\nline.ts",
      "scripts/nul.ts",
      'scripts/quo"te.ts',
      "scripts/tab\there.ts",
    ];
    const before = (path: string) =>
      path === "scripts/nul.ts" ? 'export const nul = "\0";\n' : "export const a = 1;\n";
    const { root, base } = fixture({
      ...Object.fromEntries(odd.map((path) => [path, before(path)])),
      "scripts/mutants/café.ts": catalog([
        '{ id: "café keeps a", file: "scripts/café.ts", find: "1", replace: "2", catcher: { test: "scripts/café.test.ts", title: "a" } }',
      ]),
    });
    commit(
      root,
      Object.fromEntries(odd.map((path) => [path, `${before(path)}export const b = 2;\n`])),
    );
    const { stdout, ...rest } = mutate(root, "--changed", base);
    expect({ ...rest, stdout: stdout.join("\n") }).toStrictEqual({
      code: 1,
      stdout: [
        `mutate --changed ${base}: 6 changed source files, 0 added or changed mutants`,
        ...odd.flatMap((path) => [path, "  no added or changed mutant"]),
        "",
      ].join("\n"),
      stderr: expect.stringContaining(
        [
          "mutate --changed: 6 source files gained code that no added or changed mutant points at:",
          ...odd.map((path) => `  ${path}`),
          "Add a mutant ",
        ].join("\n"),
      ),
      left: [],
    });
  });

  it("names each source file whose committed content gained code: a symlink pointed at another file, a file that replaced a submodule, and a file whose diff driver hides its text", () => {
    const { root, base: first } = fixture({
      ".gitattributes": "scripts/hidden.ts diff=hide\n",
      "outside/one.ts": "// a value\nexport const value = 1;\n",
      "outside/two.ts": "// a value\nexport const value = 2;\n",
      "scripts/hidden.ts": "export const a = 1;\n",
    });
    git(root, "config", "diff.hide.textconv", "true");
    symlinkSync("../outside/one.ts", join(root, "scripts/value.ts"));
    git(root, "update-index", "--add", "--cacheinfo", `160000,${first},scripts/sub.ts`);
    git(root, "add", "scripts/value.ts");
    git(root, "commit", "-qm", "base", "--no-verify");
    const base = git(root, "rev-parse", "HEAD");
    rmSync(join(root, "scripts/value.ts"));
    symlinkSync("../outside/two.ts", join(root, "scripts/value.ts"));
    commit(root, {
      "scripts/hidden.ts": "export const a = 1;\nexport const b = 2;\n",
      "scripts/sub.ts": "export const sub = 2;\n",
    });
    expect(mutate(root, "--changed", base)).toStrictEqual({
      code: 1,
      stdout: [
        `mutate --changed ${base}: 3 changed source files, 0 added or changed mutants`,
        "scripts/hidden.ts",
        "  no added or changed mutant",
        "scripts/sub.ts",
        "  no added or changed mutant",
        "scripts/value.ts",
        expect.stringMatching(
          /^ {2}could not parse \(SyntaxError: .+\), so every added non-blank line counts as code$/u,
        ),
        "  no added or changed mutant",
        "",
      ],
      stderr: expect.stringContaining(
        "3 source files gained code that no added or changed mutant points at:\n  scripts/hidden.ts\n  scripts/sub.ts\n  scripts/value.ts\n",
      ),
      left: [],
    });
  });

  it("refuses a tree with changes before it runs a catalog in it", () => {
    const { root, base } = fixture({ "scripts/mutants/greet.ts": catalog([]) });
    writeFileSync(
      join(root, "scripts/mutants/greet.ts"),
      `throw new Error("a catalog ran");\n${catalog([])}`,
    );
    expect(mutate(root, "--changed", base)).toStrictEqual({
      code: 1,
      stdout: [""],
      stderr: expect.stringMatching(
        /^mutate: the working tree has changes, .*\n {2} M scripts\/mutants\/greet.ts\n/u,
      ),
      left: [],
    });
  });

  it("removes its temporary dirs when stopped while it reads a catalog at base", async () => {
    const signals = mkdtempSync(join(tmpdir(), "mutate-cli-signal-"));
    roots.push(signals);
    const reading = join(signals, "reading");
    const { root, base } = fixture({
      "scripts/mutants/greet.ts": `await Bun.write(${JSON.stringify(reading)}, "");\nawait new Promise((resolve) => setTimeout(resolve, 60_000));\n${catalog([])}`,
    });
    commit(root, { "scripts/mutants/greet.ts": catalog([]) });
    const scratch = mkdtempSync(join(tmpdir(), "mutate-cli-tmp-"));
    roots.push(scratch);
    const child = spawn(process.execPath, ["scripts/mutate.ts", "--changed", base], {
      cwd: root,
      env: { ...process.env, NO_COLOR: "1", TMPDIR: scratch },
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += String(chunk)));
    const exited = new Promise((resolve) => child.on("exit", resolve));
    while (!existsSync(reading) && child.exitCode === null) await sleep(20);
    const before = readdirSync(scratch).map((name) => name.replace(/-[^-]+$/u, ""));
    child.kill("SIGTERM");
    expect([await exited, stderr, before.toSorted(), readdirSync(scratch)]).toStrictEqual([
      1,
      "mutate: stopped by SIGTERM; restored every mutated file\n",
      ["pico-mutate", "pico-mutate-base"],
      [],
    ]);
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
      left: [],
    });
  });

  it("takes no area, --only or --check beside --changed", () => {
    const { root, base } = fixture({ "scripts/mutants/greet.ts": catalog([]) });
    for (const extra of [["scripts"], ["--only", "greet"], ["--check"]])
      expect(mutate(root, "--changed", base, ...extra)).toStrictEqual({
        code: 2,
        stdout: [""],
        stderr: expect.stringMatching(/^usage: .*--changed <base>\n$/u),
        left: [],
      });
  });

  it("exits 2 with git's error when the base names no commit", () => {
    const { root } = fixture({ "scripts/mutants/greet.ts": catalog([]) });
    expect(mutate(root, "--changed", "no-such-base")).toStrictEqual({
      code: 2,
      stdout: [""],
      stderr: expect.stringMatching(/^mutate: git .* failed: fatal: .*no-such-base/u),
      left: [],
    });
  });
});

describe("bun run mutate", () => {
  it("runs a plugin's catalog when named by its area, plugin-<dir>", () => {
    const { root } = fixture({
      "plugins/demo/src/greet.ts": shout,
      "plugins/demo/src/greet.test.ts": greetTest,
      "plugins/demo/test/mutants/greet.ts": catalog([
        pluginMutant("shout keeps the case", "toUpperCase()", "toLowerCase()", "shouts"),
      ]),
    });
    expect(mutate(root, "plugin-demo")).toStrictEqual({
      code: 0,
      stdout: [
        expect.stringMatching(/^baseline plugin-demo: 1 of 1 catchers pass/u),
        expect.stringMatching(/^caught {3}shout keeps the case {2}\(1 failed: shouts/u),
        expect.stringMatching(/^plugin-demo: 1 mutants, 1 caught, 0 survived, 0 errors/u),
        expect.stringMatching(/^total: 1 mutants/u),
        "all 1 mutants caught",
        "",
      ],
      stderr: "",
      left: [],
    });
  }, 30_000);

  it("refuses catalogs in two directories that share an area, naming both, with --check and --changed", () => {
    const { root, base } = fixture({
      "packages/plugin-api/test/mutants/greet.ts": catalog([]),
      "plugins/api/test/mutants/greet.ts": catalog([]),
    });
    for (const args of [["--check"], ["--changed", base]])
      expect(mutate(root, ...args)).toStrictEqual({
        code: 2,
        stdout: [""],
        stderr:
          "mutate: the catalogs in packages/plugin-api/test/mutants and plugins/api/test/mutants share the area plugin-api; rename one package directory so each area names one package\n",
        left: [],
      });
  });
});

describe("bun run mutate --shard", () => {
  it("runs each mutant of every area in exactly one shard, with each catcher's baseline once and each area spread across the shards", () => {
    const { root } = fixture({
      "scripts/greet.ts": shout,
      "scripts/greet.test.ts": greetTest,
      "plugins/demo/src/greet.ts": shout,
      "plugins/demo/src/greet.test.ts": greetTest,
      "plugins/demo/test/mutants/greet.ts": catalog([
        pluginMutant("demo shout keeps the case", "toUpperCase()", "toLowerCase()", "shouts"),
        pluginMutant("demo greet drops the name", "hello ${name}", "hello", "greets by name"),
      ]),
      "scripts/mutants/greet.ts": catalog([
        mutant("greet drops the name", "hello ${name}", "hello", "greets by name"),
        mutant("greet says bye", "`hello ", "`bye ", "greets by name"),
        mutant("shout keeps the case", "toUpperCase()", "toLowerCase()", "shouts"),
      ]),
    });
    const shards = ["1/3", "2/3", "3/3"].map((shard) => mutate(root, "--shard", shard));
    expect(shards.map(({ code, stderr, left }) => ({ code, stderr, left }))).toStrictEqual(
      Array.from({ length: 3 }, () => ({ code: 0, stderr: "", left: [] })),
    );
    const lines = shards.flatMap(({ stdout }) => stdout);
    expect(
      lines.flatMap((line) => /^caught {3}(.+?) {2}\(/u.exec(line)?.[1] ?? []).toSorted(),
    ).toStrictEqual([
      "demo greet drops the name",
      "demo shout keeps the case",
      "greet drops the name",
      "greet says bye",
      "shout keeps the case",
    ]);
    expect(
      lines.flatMap((line) => /^(baseline .+ pass),/u.exec(line)?.[1] ?? []).toSorted(),
    ).toStrictEqual([
      "baseline plugin-demo: 1 of 1 catchers pass",
      "baseline plugin-demo: 1 of 1 catchers pass",
      "baseline scripts: 1 of 1 catchers pass",
      "baseline scripts: 1 of 1 catchers pass",
    ]);
  }, 60_000);

  it("passes a shard that holds no mutant, saying it is empty", () => {
    const { root } = fixture({
      "scripts/greet.ts": shout,
      "scripts/greet.test.ts": greetTest,
      "scripts/mutants/greet.ts": catalog([
        mutant("greet drops the name", "hello ${name}", "hello", "greets by name"),
      ]),
    });
    expect(mutate(root, "--shard", "2/2")).toStrictEqual({
      code: 0,
      stdout: ["shard 2/2 holds no mutant", ""],
      stderr: "",
      left: [],
    });
  });

  it("refuses a shard that is not <index>/<count> with 1 <= index <= count", () => {
    const { root } = fixture({ "scripts/mutants/greet.ts": catalog([]) });
    for (const shard of ["0/3", "4/3", "3", "1/0", "a/b", "1/2/3", "-1/3"])
      expect(mutate(root, "--shard", shard)).toStrictEqual({
        code: 2,
        stdout: [""],
        stderr: `mutate: --shard takes <index>/<count> with 1 <= index <= count, such as 1/3; got ${shard}\n`,
        left: [],
      });
  });

  it("takes no area, --only, --check or --changed beside --shard", () => {
    const { root, base } = fixture({ "scripts/mutants/greet.ts": catalog([]) });
    for (const extra of [["scripts"], ["--only", "greet"], ["--check"], ["--changed", base]])
      expect(mutate(root, "--shard", "1/2", ...extra)).toStrictEqual({
        code: 2,
        stdout: [""],
        stderr: expect.stringMatching(/^usage: .*--shard <index>\/<count>.*\n$/u),
        left: [],
      });
  });
});
