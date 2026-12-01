import { describe, expect, it } from "vitest";
import { compareTests, exitCode } from "./split-proof.ts";

const proof = (
  before: Record<string, string>,
  after: Record<string, string>,
): { readonly changes: ReturnType<typeof compareTests>; readonly exit: 0 | 1 } => {
  const files = (sources: Record<string, string>) =>
    Object.entries(sources).map(([path, source]) => ({ path, source }));
  const changes = compareTests(files(before), files(after));
  return {
    changes: changes.toSorted((a, b) => a.name.localeCompare(b.name)),
    exit: exitCode(changes),
  };
};

const twoTests = `describe("cart", () => {
  it("adds an item", () => {
    expect(add([], "pen")).toEqual(["pen"]);
  });
  it("totals the prices", () => {
    expect(total([1, 2])).toBe(3);
  });
});
`;

describe("split-proof", () => {
  it("reports a test moved to another file as moved, even reformatted, and reads only test files", () => {
    const helper = (result: number) =>
      `export const shared = () => it("is not a test file's test", () => ${result});\n`;
    expect(
      proof(
        { "src/cart.test.ts": twoTests, "src/helpers.ts": helper(1) },
        {
          "src/cart.test.ts": `describe("cart", () => {
  it("adds an item", () => {
    expect(add([], "pen")).toEqual(["pen"]);
  });
});
`,
          "src/total.test.ts": `describe('cart', () => {
  it('totals the prices', () => {
    // moved from cart.test.ts
    expect(total([1, 2,])).toBe(3) // reformatted
})
})
`,
          "src/helpers.ts": helper(2),
        },
      ),
    ).toStrictEqual({
      changes: [
        { kind: "unchanged", name: "cart > adds an item", file: "src/cart.test.ts" },
        {
          kind: "moved",
          name: "cart > totals the prices",
          from: "src/cart.test.ts",
          to: "src/total.test.ts",
        },
      ],
      exit: 0,
    });
  });

  it("reports a test whose body changed as changed, and exits 1", () => {
    expect(
      proof(
        { "src/cart.test.ts": twoTests },
        { "src/cart.test.ts": twoTests.replace("toBe(3)", "toBeGreaterThan(0)") },
      ),
    ).toStrictEqual({
      changes: [
        { kind: "unchanged", name: "cart > adds an item", file: "src/cart.test.ts" },
        {
          kind: "changed",
          name: "cart > totals the prices",
          from: "src/cart.test.ts",
          to: "src/cart.test.ts",
        },
      ],
      exit: 1,
    });
  });

  it("reports a removed test as removed and exits 1, and an added one as added with exit 0", () => {
    const one = `it("adds an item", () => {});\n`;
    const two = `${one}it("totals the prices", () => {});\n`;
    expect(proof({ "a.test.ts": two }, { "b.test.ts": one })).toStrictEqual({
      changes: [
        { kind: "moved", name: "adds an item", from: "a.test.ts", to: "b.test.ts" },
        { kind: "removed", name: "totals the prices", file: "a.test.ts" },
      ],
      exit: 1,
    });
    expect(proof({ "a.test.ts": one }, { "a.test.ts": two })).toStrictEqual({
      changes: [
        { kind: "unchanged", name: "adds an item", file: "a.test.ts" },
        { kind: "added", name: "totals the prices", file: "a.test.ts" },
      ],
      exit: 0,
    });
  });

  it.each([
    [
      "an it.each table",
      "adds %s",
      `it.each([[1], [2]])("adds %s", (n) => {});`,
      `it.each([[1], [3]])("adds %s", (n) => {});`,
    ],
    [
      "an it.each tagged table",
      "adds $a",
      'it.each`\n  a\n  ${1}\n`("adds $a", ({ a }) => {});',
      'it.each`\n  a\n  ${2}\n`("adds $a", ({ a }) => {});',
    ],
    [
      "an it.effect.prop arbitrary",
      "adds",
      `it.effect.prop("adds", [Schema.Int], (n) => {});`,
      `it.effect.prop("adds", [Schema.Number], (n) => {});`,
    ],
    ["a skip", "adds", `test("adds", () => {});`, `test.skip("adds", () => {});`],
    [
      "a describe.each table",
      "%s > adds",
      `describe.each([1])("%s", () => { it("adds", () => {}); });`,
      `describe.each([2])("%s", () => { it("adds", () => {}); });`,
    ],
    [
      "a describe.each tagged table",
      "with $a > adds",
      'describe.each`\n  a\n  ${1}\n`("with $a", () => { it("adds", () => {}); });',
      'describe.each`\n  a\n  ${2}\n`("with $a", () => { it("adds", () => {}); });',
    ],
  ])("sees a change to %s, also inside a loop", (_, name, before, after) => {
    const looped = (code: string) => `for (const round of [1]) ${code}`;
    expect(proof({ "a.test.ts": looped(before) }, { "a.test.ts": looped(after) })).toStrictEqual({
      changes: [{ kind: "changed", name, from: "a.test.ts", to: "a.test.ts" }],
      exit: 1,
    });
  });

  it.each([
    [
      "@ts-expect-error becoming @ts-ignore",
      "changed",
      "@ts-expect-error a string",
      "@ts-ignore a string",
    ],
    ["a reworded directive", "unchanged", "@ts-expect-error a string", "@ts-expect-error text"],
    ["a reworded plain comment", "unchanged", "a string is no number", "text is no number"],
  ])("reads %s in a test's body as %s", (_, kind, before, after) => {
    const test = (comment: string) =>
      `it("rejects", () => {\n  // ${comment}\n  takesNumber("1");\n});\n`;
    expect(
      proof({ "a.test.ts": test(before) }, { "a.test.ts": test(after) }).changes,
    ).toStrictEqual([
      kind === "changed"
        ? { kind, name: "rejects", from: "a.test.ts", to: "a.test.ts" }
        : { kind, name: "rejects", file: "a.test.ts" },
    ]);
  });

  it("sees the tests a wrapper with another name registers, so removing one exits 1", () => {
    const tests = (
      ...more: ReadonlyArray<string>
    ) => `const contract = (title, body) => it.effect(title, () => body);
const myTest = test.extend(fixtures);
contract("creates", Effect.void);
describe("sends", () => {
  myTest("twice", ({ db }) => expect(db.sent).toBe(2));
${more.join("\n")}
});
`;
    expect(
      proof({ "a.test.ts": tests(`  contract("once", Effect.void);`) }, { "a.test.ts": tests() }),
    ).toStrictEqual({
      changes: [
        { kind: "unchanged", name: "creates", file: "a.test.ts" },
        { kind: "unchanged", name: "fixtures", file: "a.test.ts" },
        { kind: "removed", name: "sends > once", file: "a.test.ts" },
        { kind: "unchanged", name: "sends > twice", file: "a.test.ts" },
        { kind: "unchanged", name: "title", file: "a.test.ts" },
      ],
      exit: 1,
    });
  });

  it("reads a wrapper whose function registers tests as a describe level, so its tests move one by one", () => {
    const layer = (...tests: ReadonlyArray<string>) =>
      `layer(Live)("sessions", (it) => {\n${tests.map((title) => `  it.effect("${title}", () => Effect.void);`).join("\n")}\n});\n`;
    expect(
      proof(
        { "a.test.ts": layer("create", "send") },
        { "a.test.ts": layer("create"), "b.test.ts": layer("send") },
      ),
    ).toStrictEqual({
      changes: [
        { kind: "unchanged", name: "sessions > create", file: "a.test.ts" },
        { kind: "moved", name: "sessions > send", from: "a.test.ts", to: "b.test.ts" },
      ],
      exit: 0,
    });
  });

  it("reads a wrapper whose function holds no it or test call as one test, so each line of its body counts", () => {
    const wrapper = (expected: string) =>
      `contract("writes", () => {\n  write("a.txt", "text");\n  expect(read("a.txt")).toBe("${expected}");\n});\n`;
    expect(proof({ "a.test.ts": wrapper("text") }, { "a.test.ts": wrapper("txt") })).toStrictEqual({
      changes: [{ kind: "changed", name: "writes", from: "a.test.ts", to: "a.test.ts" }],
      exit: 1,
    });
  });

  it("counts identical tests one by one, so one of two duplicates going away is a removal", () => {
    const test = `it("adds an item", () => {});\n`;
    expect(proof({ "a.test.ts": test + test }, { "b.test.ts": test })).toStrictEqual({
      changes: [
        { kind: "moved", name: "adds an item", from: "a.test.ts", to: "b.test.ts" },
        { kind: "removed", name: "adds an item", file: "a.test.ts" },
      ],
      exit: 1,
    });
  });
});
