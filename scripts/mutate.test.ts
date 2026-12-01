import { describe, expect, it } from "vitest";
import {
  type Catcher,
  check,
  decodeCatalog,
  exitCode,
  type Mutant,
  run,
  type Verdict,
  type Workspace,
} from "./mutate-runner.ts";

const head: Readonly<Record<string, string>> = {
  "src/add.ts": "export const add = (a, b) => a + b;\n",
  "src/sum.ts": "export const sum = (xs) => xs.reduce(add, 0);\n",
  "src/add.test.ts": "...",
};

const catchers: Record<string, (tree: ReadonlyMap<string, string>) => Verdict> = {
  adds: (tree) =>
    tree.get("src/add.ts")?.includes("a + b") === true
      ? { kind: "passed" }
      : { kind: "failed", detail: "add(1, 2): expected 3" },
  sums: (tree) =>
    tree.get("src/add.ts")?.includes("a + b") === true ||
    tree.get("src/sum.ts")?.includes(", 0)") === true
      ? { kind: "passed" }
      : { kind: "failed", detail: "sum([]): expected 0" },
  "matches nothing": () => ({ kind: "empty" }),
  "already fails": () => ({ kind: "failed", detail: "expected 3" }),
  "does not load": (tree) =>
    tree.get("src/add.ts")?.includes("a + b") === true
      ? { kind: "passed" }
      : { kind: "broken", detail: "SyntaxError in src/add.ts" },
};

const workspace = (changed: Record<string, string> = {}) => {
  const tree = new Map<string, string>(Object.entries({ ...head, ...changed }));
  const space: Workspace = {
    changes: async () =>
      [...tree]
        .filter(([path, text]) => head[path] !== text)
        .map(([path]) => ({ status: " M", path })),
    read: (file) => tree.get(file),
    exists: (path) => [...tree.keys()].some((file) => file === path || file.startsWith(`${path}/`)),
    write: (file, text) => void tree.set(file, text),
    run: async (catcher: Catcher) =>
      "test" in catcher
        ? (catchers[catcher.title]?.(tree) ?? { kind: "empty" })
        : { kind: "passed" },
    log: () => undefined,
    now: () => 0,
  };
  return { tree, space };
};

const mutant = (id: string, find: string, replace: string, title = "adds"): Mutant => ({
  area: "demo",
  id,
  edits: [{ file: "src/add.ts", find, replace }],
  catcher: { test: "src/add.test.ts", title },
});

const outcomes = (report: Awaited<ReturnType<typeof run>>) =>
  report.kind === "ran"
    ? report.results.map(({ mutant, outcome }) => [mutant.id, outcome])
    : report;

describe("mutate", () => {
  it("records a mutant its catcher fails on as caught and one it passes as survived, then restores the files", async () => {
    const { tree, space } = workspace();
    const report = await run(
      [mutant("subtracts", "a + b", "a - b"), mutant("renames b", "(a, b)", "(a, c)")],
      space,
    );
    expect([outcomes(report), exitCode(report)]).toStrictEqual([
      [
        ["subtracts", "caught"],
        ["renames b", "survived"],
      ],
      1,
    ]);
    expect(Object.fromEntries(tree)).toStrictEqual(head);
  });

  it("exits 0 when every mutant is caught, applying every edit of a mutant at once", async () => {
    const { tree, space } = workspace();
    const both: Mutant = {
      ...mutant("adds and sums wrong", "a + b", "a - b", "sums"),
      edits: [
        { file: "src/add.ts", find: "a + b", replace: "a - b" },
        { file: "src/sum.ts", find: ", 0)", replace: ", 1)" },
      ],
    };
    const report = await run([mutant("subtracts", "a + b", "a - b"), both], space);
    expect([outcomes(report), exitCode(report)]).toStrictEqual([
      [
        ["subtracts", "caught"],
        ["adds and sums wrong", "caught"],
      ],
      0,
    ]);
    expect(Object.fromEntries(tree)).toStrictEqual(head);
  });

  it("counts a catcher that cannot run under a mutant as an error, not a catch", async () => {
    const report = await run(
      [mutant("breaks", "a + b", "a +", "does not load")],
      workspace().space,
    );
    expect([outcomes(report), exitCode(report)]).toStrictEqual([[["breaks", "error"]], 1]);
  });

  it("reports a find that matches no text or two texts as stale, and a catcher file that is gone, and runs no mutant", async () => {
    const { tree, space } = workspace();
    const mutants = [
      mutant("subtracts", "a + b", "a - b"),
      mutant("gone", "a * b", "a / b"),
      mutant("twice", "b", "c"),
      { ...mutant("lost", "a + b", "a - b"), catcher: { test: "src/gone.test.ts", title: "adds" } },
    ];
    const report = await run(mutants, space);
    expect([report, exitCode(report)]).toStrictEqual([
      {
        kind: "stale",
        problems: [
          expect.stringContaining("gone: find matches 0 times in src/add.ts"),
          expect.stringContaining("twice: find matches 2 times in src/add.ts"),
          expect.stringContaining("lost: the catcher's src/gone.test.ts does not exist"),
        ],
      },
      1,
    ]);
    expect(check(mutants, space)).toStrictEqual(report);
    expect(Object.fromEntries(tree)).toStrictEqual(head);
  });

  it("checks every find without running a catcher, on a tree with changes too", async () => {
    const { space } = workspace({ "src/sum.ts": "export const sum = () => 0;\n" });
    const report = check([mutant("subtracts", "a + b", "a - b")], space);
    expect([report, exitCode(report)]).toStrictEqual([{ kind: "checked", mutants: 1 }, 0]);
  });

  it("refuses a tree with changes, naming each changed file, and leaves it as it was", async () => {
    const left = "export const add = (a, b) => a - b;\n";
    const { tree, space } = workspace({ "src/add.ts": left });
    const report = await run([mutant("subtracts", "a - b", "a + b")], space);
    expect([report, exitCode(report)]).toStrictEqual([
      { kind: "dirty", files: [" M src/add.ts"] },
      1,
    ]);
    expect(tree.get("src/add.ts")).toBe(left);
  });

  it.each([
    ["already fails on the unmutated tree", "already fails", "failed"],
    ["matches no test", "matches nothing", "empty"],
  ])("stops before any mutant when a catcher %s", async (_, title, verdict) => {
    const report = await run(
      [mutant("subtracts", "a + b", "a - b"), mutant("renames b", "(a, b)", "(a, c)", title)],
      workspace().space,
    );
    expect([report, exitCode(report)]).toStrictEqual([
      {
        kind: "baseline",
        failures: [
          {
            catcher: `src/add.test.ts -t "${title}"`,
            verdict: expect.objectContaining({ kind: verdict }),
          },
        ],
      },
      1,
    ]);
  });

  it("decodes a catalog, giving each extra edit the mutant's file unless it names one", () => {
    const entry = {
      id: "subtracts",
      file: "src/add.ts",
      find: "a + b",
      replace: "a - b",
      also: [
        { find: "(a, b)", replace: "(b, a)" },
        { file: "src/sum.ts", find: "0", replace: "1" },
      ],
      catcher: { typecheck: "src" },
    };
    expect(decodeCatalog("demo", [entry])).toStrictEqual([
      {
        area: "demo",
        id: "subtracts",
        edits: [
          { file: "src/add.ts", find: "a + b", replace: "a - b" },
          { file: "src/add.ts", find: "(a, b)", replace: "(b, a)" },
          { file: "src/sum.ts", find: "0", replace: "1" },
        ],
        catcher: { typecheck: "src" },
      },
    ]);
    expect(() => decodeCatalog("demo", [{ ...entry, replce: "a - b" }])).toThrow(/replce/u);
  });
});
