import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeRelease } from "./release.ts";
import { releaseVersion } from "./release/version.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const tempRoot = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "release-")));
  roots.push(root);
  return root;
};

const written = (root: string, files: Readonly<Record<string, string>>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
};

const git = (root: string, ...args: string[]) => {
  const run = Bun.spawnSync(
    ["git", "-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args],
    { cwd: root },
  );
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
};

const store = "node_modules/.bun";

// A checkout like this one: the runtime, the pages of the desktop and the phone, two plugins with a page half between them, one npm package
// that needs another, and links where bun install puts them.
const checkout = (more: Readonly<Record<string, string>> = {}) => {
  const root = join(tempRoot(), "checkout");
  written(root, {
    ".gitignore": "node_modules\nnotes.txt\n",
    "bunfig.toml": '[install]\nauto = "disable"\n',
    LICENSE: "pico's terms\n",
    "css-modules.d.ts": "// CSS Modules\n",
    "text-imports.d.ts": "// text imports\n",
    "packages/runtime/package.json":
      '{ "name": "@usepico/runtime", "type": "module", "dependencies": { "@usepico/kit": "workspace:*" } }',
    "packages/runtime/src/main.ts":
      'import { two } from "@usepico/kit";\nimport { half } from "dep/half";\nimport { one } from "effect/One";\nconsole.log(one, two, half);\n',
    "packages/kit/package.json":
      '{ "name": "@usepico/kit", "type": "module", "exports": { ".": "./src/index.ts", "./more": "./src/more.ts" }, "dependencies": { "dep": "1.0.0", "effect": "4.0.0" }, "devDependencies": { "only-dev": "1.0.0" } }',
    "packages/kit/src/index.ts": 'export const two = "two";\n',
    "packages/kit/src/more.ts": "export {};\n",
    "packages/kit/src/index.test.ts": "",
    "packages/kit/test/helper.ts": "",
    "packages/unused/package.json": '{ "name": "@usepico/unused" }',
    "plugins/board/package.json":
      '{ "name": "@usepico/board", "type": "module", "exports": { ".": "./src/daemon/index.ts", "./ui": "./src/ui.ts" }, "dependencies": { "effect": "4.0.0" } }',
    "plugins/board/src/daemon/index.ts": 'export default "daemon half";\n',
    "plugins/board/src/ui.ts": 'export { default } from "./title.ts";\n',
    "plugins/board/src/title.ts": 'export default "page half";\n',
    "plugins/board/app/package.json": '{ "name": "@usepico/board-app" }',
    "plugins/board/app/app.ts": "",
    "plugins/board/notes.txt": "ignored by git\n",
    "plugins/gone/node_modules/left.txt": "",
    "plugins/ui/desktop/package.json":
      '{ "name": "@usepico/ui-desktop", "exports": { "./shell": "./src/shell.ts" }, "devDependencies": { "only-dev": "1.0.0" } }',
    "plugins/ui/desktop/src/shell.ts": "",
    "plugins/ui/mobile/package.json":
      '{ "name": "@usepico/ui-mobile", "exports": { "./shell": "./src/shell.ts" } }',
    "plugins/ui/mobile/src/shell.ts": "",
    [`${store}/dep@1.0.0/node_modules/dep/package.json`]:
      '{ "name": "dep", "exports": { "./half": "./half.js" }, "dependencies": { "deep": "1.0.0" }, "optionalDependencies": { "dep-other-os": "1.0.0" } }',
    [`${store}/dep@1.0.0/node_modules/dep/half.js`]: 'export { half } from "deep";\n',
    [`${store}/dep@1.0.0/node_modules/dep/LICENSE`]: "dep's terms\n",
    [`${store}/deep@1.0.0/node_modules/deep/package.json`]:
      '{ "name": "deep", "type": "module", "main": "index.js" }',
    [`${store}/deep@1.0.0/node_modules/deep/index.js`]: 'export const half = "half";\n',
    [`${store}/effect@4.0.0/node_modules/effect/package.json`]:
      '{ "name": "effect", "type": "module", "exports": { "./package.json": "./package.json", "./*": "./dist/*.js", "./internal/*": null } }',
    [`${store}/effect@4.0.0/node_modules/effect/dist/One.js`]: 'export const one = "one";\n',
    [`${store}/only-dev@1.0.0/node_modules/only-dev/package.json`]: '{ "name": "only-dev" }',
    ...more,
  });
  for (const [path, to] of [
    ["packages/runtime/node_modules/@usepico/kit", "../../../kit"],
    ["packages/kit/node_modules/dep", `../../../${store}/dep@1.0.0/node_modules/dep`],
    ["packages/kit/node_modules/effect", `../../../${store}/effect@4.0.0/node_modules/effect`],
    ["plugins/board/node_modules/effect", `../../../${store}/effect@4.0.0/node_modules/effect`],
    [`${store}/dep@1.0.0/node_modules/deep`, "../../deep@1.0.0/node_modules/deep"],
    // The entry's own import of dep, which only an import from main.ts needs.
    ["packages/runtime/node_modules/dep", `../../../${store}/dep@1.0.0/node_modules/dep`],
  ] as const) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    symlinkSync(to, join(root, path));
  }
  git(root, "init", "--quiet");
  git(root, "add", ".");
  git(root, "commit", "--quiet", "-m", "a");
  return root;
};

const filesUnder = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((path) => !path.startsWith("node_modules") && statSync(join(dir, path)).isFile())
    .toSorted();

describe("writeRelease", () => {
  it("writes pico's packages without their tests and what git ignores, and each npm package they need whole, by the dependencies their package.json files name", async () => {
    const root = checkout();
    written(root, { "plugins/board/src/new.ts": "" });
    const out = join(dirname(root), "out");
    await writeRelease(root, out);
    const shipped = (dir: string) => filesUnder(join(out, dir));
    expect(readdirSync(out).toSorted()).toEqual([
      "LICENSE",
      "bunfig.toml",
      "no-such-module.d.in-pico.ts",
      "no-such-module.in-pico.js",
      "node_modules",
      "packages",
      "pico-runtime",
      "plugins",
      "release.json",
      "tsconfig.json",
      "types",
    ]);
    expect(readdirSync(join(out, "packages")).toSorted()).toEqual(["kit", "runtime"]);
    expect(shipped("packages/kit/src")).toEqual(["index.ts", "more.ts"]);
    expect(existsSync(join(out, "packages/kit/test"))).toBe(false);
    expect(readdirSync(join(out, "plugins")).toSorted()).toEqual(["board", "ui"]);
    expect(shipped("plugins/ui")).toEqual([
      "desktop/package.json",
      "desktop/src/shell.ts",
      "mobile/package.json",
      "mobile/src/shell.ts",
    ]);
    expect(shipped("plugins/board")).toEqual([
      "package.json",
      "src/daemon/index.ts",
      "src/new.ts",
      "src/title.ts",
      "src/ui.ts",
    ]);
    expect(readdirSync(join(out, store)).toSorted()).toEqual([
      "deep@1.0.0",
      "dep@1.0.0",
      "effect@4.0.0",
    ]);
    expect(shipped(`${store}/dep@1.0.0/node_modules/dep`)).toEqual([
      "LICENSE",
      "half.js",
      "package.json",
    ]);
    expect(JSON.parse(readFileSync(join(out, "release.json"), "utf8"))).toEqual({
      version: releaseVersion(root),
    });
  });

  it("runs after the checkout is gone and the release has moved", async () => {
    const root = checkout({
      "packages/runtime/package.json":
        '{ "name": "@usepico/runtime", "type": "module", "dependencies": { "@usepico/kit": "workspace:*", "dep": "1.0.0" } }',
    });
    const out = join(dirname(root), "out");
    await writeRelease(root, out);
    rmSync(root, { recursive: true });
    const moved = join(tempRoot(), "moved");
    renameSync(out, moved);
    const run = Bun.spawnSync([
      join(moved, "pico-runtime"),
      `--config=${moved}/bunfig.toml`,
      `--tsconfig-override=${moved}/tsconfig.json`,
      join(moved, "packages/runtime/src/main.ts"),
    ]);
    expect(run.stderr.toString()).toBe("");
    expect(run.stdout.toString()).toBe("one two half\n");
  });

  it("maps every export of effect and of pico's packages to the release's copy, any other name in them to a module that is none, and no npm package's", async () => {
    const root = checkout();
    const out = join(dirname(root), "out");
    await writeRelease(root, out);
    const { compilerOptions } = JSON.parse(readFileSync(join(out, "tsconfig.json"), "utf8"));
    expect(compilerOptions.paths).toEqual({
      "@usepico/kit": ["./packages/kit/src/index.ts"],
      "@usepico/kit/more": ["./packages/kit/src/more.ts"],
      "@usepico/ui-desktop/shell": ["./plugins/ui/desktop/src/shell.ts"],
      "@usepico/ui-mobile/shell": ["./plugins/ui/mobile/src/shell.ts"],
      "@usepico/board": ["./plugins/board/src/daemon/index.ts"],
      "@usepico/board/ui": ["./plugins/board/src/ui.ts"],
      "effect/package.json": [`./${store}/effect@4.0.0/node_modules/effect/package.json`],
      "effect/*": [
        `./${store}/effect@4.0.0/node_modules/effect/dist/*`,
        "./no-such-module.in-pico",
      ],
      "@usepico/*": ["./no-such-module.in-pico"],
    });
    expect(compilerOptions.types).toEqual(["bun", "css-modules", "text-imports"]);
    expect(filesUnder(join(out, "types"))).toEqual([
      "css-modules/index.d.ts",
      "text-imports/index.d.ts",
    ]);
  });

  it("fails naming a dependency that is not installed", async () => {
    const root = checkout();
    rmSync(join(root, store, "dep@1.0.0/node_modules/deep"));
    await expect(writeRelease(root, join(dirname(root), "out"))).rejects.toThrow(
      `${store}/dep@1.0.0/node_modules/dep depends on deep, which is not installed; run bun install`,
    );
  });

  it("fails naming a dependency that is linked to a package outside the checkout, whose own dependency is not installed", async () => {
    const root = checkout();
    const linked = join(tempRoot(), "deep");
    written(linked, {
      "package.json": '{ "name": "deep", "dependencies": { "absent": "1.0.0" } }',
    });
    const link = join(root, store, "dep@1.0.0/node_modules/deep");
    rmSync(link);
    symlinkSync(linked, link);
    await expect(writeRelease(root, join(dirname(root), "out"))).rejects.toThrow(
      `${store}/dep@1.0.0/node_modules/dep depends on deep, which is linked to ${linked}, outside the checkout; run bun install`,
    );
  });

  it("fails, and changes nothing there, when the directory to write exists", async () => {
    const root = checkout();
    const out = join(dirname(root), "out");
    written(out, { "release.json": "an earlier one\n" });
    await expect(writeRelease(root, out)).rejects.toThrow(out);
    expect(readdirSync(out)).toEqual(["release.json"]);
    expect(readFileSync(join(out, "release.json"), "utf8")).toBe("an earlier one\n");
  });

  it("fails, and writes no release.json, when the checkout changes while it is written", async () => {
    const root = checkout();
    const out = join(dirname(root), "out");
    const writing = writeRelease(root, out);
    appendFileSync(join(root, "packages/kit/src/more.ts"), "// edited\n");
    await expect(writing).rejects.toThrow(
      `${root} changed while its release was written; write it again`,
    );
    expect(existsSync(join(out, "release.json"))).toBe(false);
  });

  it("names a build given a published version by it and records the full commit, and refuses a name that is no published version", async () => {
    const root = checkout();
    const out = join(dirname(root), "out");
    await writeRelease(root, out, "2026.1229.0");
    const head = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root })
      .stdout.toString()
      .trim();
    expect(head).toMatch(/^[0-9a-f]{40}$/u);
    expect(JSON.parse(readFileSync(join(out, "release.json"), "utf8"))).toEqual({
      version: "2026.1229.0",
      commit: head,
    });
    const other = join(dirname(root), "other");
    await expect(writeRelease(root, other, "f28009b90c7f")).rejects.toThrow(
      "f28009b90c7f is not a version of the form YYYY.MMDD.N",
    );
    expect(existsSync(other)).toBe(false);
  });

  it("refuses to give a published version to a checkout with changes that are not committed, and writes nothing", async () => {
    const root = checkout();
    written(root, { "plugins/board/src/new.ts": "" });
    const out = join(dirname(root), "out");
    await expect(writeRelease(root, out, "2026.1229.0")).rejects.toThrow(
      "has changes that are not committed, so a build named 2026.1229.0 would not be its commit",
    );
    expect(existsSync(out)).toBe(false);
    await writeRelease(root, out);
    expect(JSON.parse(readFileSync(join(out, "release.json"), "utf8"))).toEqual({
      version: releaseVersion(root),
    });
  });
});

// A repository of its own inside the checkout, which git lists as one directory.
const nested = (root: string, dir: string, files: Readonly<Record<string, string>>) => {
  written(join(root, dir), files);
  git(join(root, dir), "init", "--quiet");
};

describe("writeRelease from a checkout with other things in it", () => {
  it("ships a repository nested in plugins/ that git does not track, and one nested in a plugin, without their node_modules", async () => {
    const root = checkout();
    nested(root, "plugins/mine", {
      "package.json": '{ "name": "@acme/mine", "exports": { ".": "./src/index.ts" } }',
      "src/index.ts": "",
      ".gitignore": ".env\n",
      ".env": "KEY=1\n",
    });
    mkdirSync(join(root, "plugins/mine/node_modules"));
    symlinkSync("../../../packages/kit", join(root, "plugins/mine/node_modules/kit"));
    nested(root, "plugins/board/src/icons", { "bell.svg": "<svg/>" });
    const out = join(dirname(root), "out");
    await writeRelease(root, out);
    expect(filesUnder(join(out, "plugins/mine"))).toEqual([
      ".gitignore",
      "package.json",
      "src/index.ts",
    ]);
    expect(existsSync(join(out, "plugins/board/src/icons/bell.svg"))).toBe(true);
  });

  it("writes into the checkout only where git ignores it, and elsewhere stops before it writes, naming both", async () => {
    const root = checkout();
    const home = join(root, "h/cache/release");
    await expect(writeRelease(root, home)).rejects.toThrow(
      `${home} is inside the checkout ${root} and git does not ignore it`,
    );
    expect(existsSync(join(root, "h"))).toBe(false);
    appendFileSync(join(root, ".gitignore"), "h/\n");
    await writeRelease(root, home);
    expect(existsSync(join(home, "release.json"))).toBe(true);
  });
});

describe("release.ts", () => {
  it("writes nothing when the caller that PICO_BUILD_PARENT names is gone", () => {
    const gone = Bun.spawnSync(["sh", "-c", "echo $$"]).stdout.toString().trim();
    const out = join(tempRoot(), "out");
    const run = Bun.spawnSync(
      [process.execPath, join(import.meta.dirname, "release.ts"), "--out", out],
      { env: { ...process.env, PICO_BUILD_PARENT: gone } },
    );
    expect({ code: run.exitCode, written: existsSync(out) }).toEqual({ code: 1, written: false });
  });

  it("exits 64 naming --out when it is missing", () => {
    const run = Bun.spawnSync([process.execPath, join(import.meta.dirname, "release.ts")]);
    expect({ code: run.exitCode, stderr: run.stderr.toString() }).toEqual({
      code: 64,
      stderr: "usage: bun scripts/release.ts --out <dir> [--version YYYY.MMDD.N]\n",
    });
  });
});
