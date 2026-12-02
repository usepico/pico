import { describe, expect, it } from "vitest";
import type { Verdict } from "./mutate-catchers.ts";
import { type CatalogAt, gate, gatedExitCode, renderGated } from "./mutate-changed.ts";
import type { Workspace } from "./mutate-runner.ts";

const head: Readonly<Record<string, string>> = {
  "scripts/greet.ts": "export const greet = (name: string) => `hello ${name}`;\n",
  "scripts/wave.ts": "export const wave = (name: string) => `bye ${name}`;\n",
  "scripts/hello.ts": "export const hello = greet;\n",
  "scripts/greet.test.ts": "...",
};

const passed: Verdict = { kind: "passed" };

// "pins the tree" fails on any edit to the tree; "pins nothing" never fails.
const workspace = (dirty: ReadonlyArray<string> = []) => {
  const tree = new Map(Object.entries(head));
  const lines: string[] = [];
  const space: Workspace = {
    changes: async () =>
      [...tree]
        .filter(([path, text]) => head[path] !== text)
        .map(([path]) => path)
        .concat(dirty)
        .map((path) => ({ status: " M", path })),
    read: (file) => tree.get(file),
    exists: (path) => tree.has(path),
    write: (file, text) => void tree.set(file, text),
    run: async (catcher) =>
      "test" in catcher && catcher.title === "pins the tree"
        ? [...tree].every(([path, text]) => head[path] === text)
          ? passed
          : { kind: "failed", detail: "expected the tree as committed" }
        : passed,
    log: (line) => void lines.push(line),
    now: () => 0,
  };
  return { space, lines };
};

const patch = (path: string, hunks: string): string =>
  `diff --git ${path} ${path}\nindex 1111111..2222222 100644\n--- ${path}\n+++ ${path}\n${hunks}\n`;

const entry = (id: string, file: string, find: string, title = "pins the tree") => ({
  id,
  file,
  find,
  replace: "",
  catcher: { test: "scripts/greet.test.ts", title },
});

const check = async (
  diff: string,
  files: Readonly<Record<string, string>>,
  catalogs: ReadonlyArray<CatalogAt> = [],
) => {
  const { space, lines } = workspace();
  const gated = await gate(
    {
      base: "abc1234",
      diff,
      read: (path) => files[path] ?? "",
      catalogs,
    },
    space,
  );
  return { gated, lines, exit: gatedExitCode(gated), rendered: renderGated(gated) };
};

const nothing = {
  gated: { kind: "nothing" },
  lines: [],
  exit: 0,
  rendered: [
    "mutate --changed: no source file gained code and no mutant was added or changed, so there is nothing to check",
  ],
};

const instruction =
  "Add a mutant for each new or changed behavior in these files to the package's catalog (packages/<package>/test/mutants/, or scripts/mutants/ for scripts), with `file` set to the source file and the test that pins the behavior as its catcher. No flag, comment or list skips a file.";

describe("mutate --changed", () => {
  it("says there is nothing to check when a change adds only comments, imports and re-exports, a multi-line import among them", async () => {
    const hello = `import {
  greet,
} from "./greet.ts";
import type { Name } from "./name.ts";
/* Greets
   everyone. */
// TODO(when names localize): pick by locale
export { wave } from "./wave.ts";
export * from "./farewell.ts";

export const hello = (name: Name) => greet(name);
`;
    const added = hello
      .split("\n")
      .slice(0, 10)
      .map((line) => `+${line}`)
      .join("\n");
    const result = await check(patch("scripts/hello.ts", `@@ -0,0 +1,10 @@\n${added}`), {
      "scripts/hello.ts": hello,
    });
    expect(result).toStrictEqual(nothing);
  });

  it("says there is nothing to check when a change renames a file or only deletes lines", async () => {
    const diff = `diff --git scripts/old.ts scripts/new.ts
similarity index 100%
rename from scripts/old.ts
rename to scripts/new.ts
${patch("scripts/greet.ts", "@@ -2 +1,0 @@ export const greet = (name: string) => `hello ${name}`;\n-export const shout = (name: string) => greet(name).toUpperCase();")}diff --git scripts/gone.ts scripts/gone.ts
deleted file mode 100644
index d471050..0000000
--- scripts/gone.ts
+++ /dev/null
@@ -1 +0,0 @@
-export const gone = 1;
`;
    const result = await check(diff, {
      "scripts/new.ts": "export const old = 1;\n",
      "scripts/greet.ts": head["scripts/greet.ts"] ?? "",
    });
    expect(result).toStrictEqual(nothing);
  });

  it("fails naming each source file that gained code, a type or code beside a comment, and that no added or changed mutant points at", async () => {
    const files = {
      "scripts/greet.ts": `${head["scripts/greet.ts"]}export const shout = (name: string) => greet(name).toUpperCase();\n`,
      "packages/demo/src/name.ts": "export type Name = string;\n",
      "packages/demo/src/view.tsx":
        "export const View = (name: string) => <p title={name}>hi</p>; // greets\n",
      "scripts/banner.ts":
        '/*\n++ hi\n */\nexport const banner = "hi";\nexport const loud = banner.toUpperCase();\n',
    };
    const diff = [
      patch(
        "scripts/greet.ts",
        "@@ -1,0 +2 @@\n+export const shout = (name: string) => greet(name).toUpperCase();",
      ),
      patch("packages/demo/src/name.ts", "@@ -0,0 +1 @@\n+export type Name = string;"),
      patch(
        "packages/demo/src/view.tsx",
        "@@ -1 +1 @@\n-export const View = (name: string) => <p title={name}>hi</p>;\n+export const View = (name: string) => <p title={name}>hi</p>; // greets",
      ),
      patch(
        "scripts/banner.ts",
        '@@ -1,0 +2 @@\n+++ hi\n@@ -3,0 +5 @@ export const banner = "hi";\n+export const loud = banner.toUpperCase();',
      ),
    ].join("");
    const result = await check(diff, files);
    const uncovered = [
      "scripts/greet.ts",
      "packages/demo/src/name.ts",
      "packages/demo/src/view.tsx",
      "scripts/banner.ts",
    ];
    expect(result).toStrictEqual({
      gated: { kind: "checked", uncovered, report: undefined },
      lines: [
        "mutate --changed abc1234: 4 changed source files, 0 added or changed mutants",
        ...uncovered.flatMap((path) => [path, "  no added or changed mutant"]),
      ],
      exit: 1,
      rendered: [
        "mutate --changed: 4 source files gained code that no added or changed mutant points at:",
        ...uncovered.map((path) => `  ${path}`),
        instruction,
      ],
    });
  });

  it("leaves test files, test helpers and mutant catalogs out of the source files", async () => {
    const code = "export const two = 2;\n";
    const paths = [
      "scripts/greet.test.ts",
      "packages/demo/src/view.test.tsx",
      "scripts/test/fake.ts",
      "packages/demo/src/test/fake.ts",
      "packages/demo/test/helpers.ts",
      "scripts/mutants/greet.ts",
      "packages/demo/test/mutants/greet.ts",
      "packages/demo/README.ts.md",
      "docs/two.ts",
      "scripts/greet.ts",
    ];
    const { gated } = await check(
      paths.map((path) => patch(path, `@@ -0,0 +1 @@\n+${code.trim()}`)).join(""),
      Object.fromEntries(paths.map((path) => [path, code])),
    );
    expect(gated).toStrictEqual({
      kind: "checked",
      uncovered: ["scripts/greet.ts"],
      report: undefined,
    });
  });

  it("counts a mutant added or changed since base for its file, and not one unchanged since base or one that edits the file only through also", async () => {
    const unchanged = entry("hello unchanged", "scripts/hello.ts", "greet;");
    const before = entry("greet changed", "scripts/greet.ts", "hello ${name}");
    const after = { ...before, replace: "${name}" };
    const added = {
      ...entry("wave added", "scripts/wave.ts", "bye ${name}"),
      also: [{ file: "scripts/hello.ts", find: "greet;", replace: "wave;" }],
    };
    const fresh = entry("greet in a new catalog", "scripts/greet.ts", "(name: string)");
    const diff = ["scripts/greet.ts", "scripts/wave.ts", "scripts/hello.ts"]
      .map((path) => patch(path, `@@ -0,0 +1 @@\n+${head[path]?.trim()}`))
      .join("");
    const { gated, lines, exit } = await check(diff, head, [
      { area: "scripts", base: [unchanged, before], head: [unchanged, after, added] },
      { area: "scripts", base: undefined, head: [fresh] },
    ]);
    expect([gated, lines, exit]).toStrictEqual([
      {
        kind: "checked",
        uncovered: ["scripts/hello.ts"],
        report: {
          kind: "ran",
          results: ["greet changed", "wave added", "greet in a new catalog"].map((id) => ({
            mutant: expect.objectContaining({ id }),
            outcome: "caught",
          })),
        },
      },
      [
        "mutate --changed abc1234: 3 changed source files, 3 added or changed mutants",
        "scripts/greet.ts",
        "  greet changed",
        "  greet in a new catalog",
        "scripts/wave.ts",
        "  wave added",
        "scripts/hello.ts",
        "  no added or changed mutant",
        "baseline scripts: 1 of 1 catchers pass, 0.0s",
        "caught   greet changed  (expected the tree as committed)",
        "caught   wave added  (expected the tree as committed)",
        "caught   greet in a new catalog  (expected the tree as committed)",
        "scripts: 3 mutants, 3 caught, 0 survived, 0 errors, 0.0s",
        "total: 3 mutants, 0.0s",
      ],
      1,
    ]);
  });

  it("passes when every changed source file has an added mutant and its catcher catches it", async () => {
    const { gated, exit, rendered } = await check(
      patch("scripts/wave.ts", `@@ -0,0 +1 @@\n+${head["scripts/wave.ts"]?.trim()}`),
      head,
      [{ area: "scripts", base: [], head: [entry("wave", "scripts/wave.ts", "bye")] }],
    );
    expect([gated.kind, exit, rendered]).toStrictEqual(["checked", 0, ["all 1 mutants caught"]]);
  });

  it("fails on an added mutant its catcher does not catch, though no source file changed", async () => {
    const { gated, exit, rendered } = await check("", head, [
      {
        area: "scripts",
        base: [],
        head: [
          entry("greet", "scripts/greet.ts", "hello"),
          entry("wave", "scripts/wave.ts", "bye", "pins nothing"),
        ],
      },
    ]);
    expect([gated.kind, exit, rendered]).toStrictEqual([
      "checked",
      1,
      ["1 of 2 mutants not caught:", "  survived: wave"],
    ]);
  });

  it("refuses a tree with changes before it reads a file", async () => {
    const { space, lines } = workspace(["scripts/greet.ts"]);
    const gated = await gate(
      {
        base: "abc1234",
        diff: patch("scripts/greet.ts", "@@ -0,0 +1 @@\n+export const greet = 1;"),
        read: () => {
          throw new Error("read a file of a dirty tree");
        },
        catalogs: [],
      },
      space,
    );
    expect([gated, gatedExitCode(gated), renderGated(gated)[0], lines]).toStrictEqual([
      { kind: "dirty", files: [" M scripts/greet.ts"] },
      1,
      expect.stringContaining("the working tree has changes"),
      [],
    ]);
  });
});
