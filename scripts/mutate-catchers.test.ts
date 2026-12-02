import { describe, expect, it } from "vitest";
import { typecheckVerdict, vitestVerdict } from "./mutate-catchers.ts";

const vitestReport = (tests: ReadonlyArray<"passed" | "failed">, message = "") =>
  JSON.stringify({
    numPassedTests: tests.filter((status) => status === "passed").length,
    testResults: [
      {
        message,
        assertionResults: tests.map((status, index) => ({
          fullName: `cart adds item ${index}`,
          status,
          failureMessages: status === "failed" ? ["expected 3 to be 2"] : [],
        })),
      },
    ],
  });

describe("vitestVerdict", () => {
  it.each([
    ["a failed test", "failed", 1, vitestReport(["passed", "failed"])],
    ["exit 0 with a passed test", "passed", 0, vitestReport(["passed"])],
    ["exit 0 with no test", "empty", 0, vitestReport([])],
    ["a non-zero exit with only passed tests", "broken", 1, vitestReport(["passed"])],
    ["a file that fails to load", "broken", 1, vitestReport([], "SyntaxError: Unexpected token")],
    ["no report", "broken", 1, undefined],
    ["a report that is not vitest's", "broken", 0, "{}"],
  ])("reads %s as %s", (_, kind, code, json) => {
    expect(vitestVerdict({ code, json, output: "Error: unhandled rejection" }).kind).toBe(kind);
  });

  it("names the first failed test and the reason a run broke", () => {
    expect([
      vitestVerdict({ code: 1, json: vitestReport(["passed", "failed"]), output: "" }),
      vitestVerdict({
        code: 1,
        json: vitestReport(["passed"]),
        output: "⎯⎯ Unhandled Rejection ⎯⎯\nError: boom\n ❯ a.test.ts:4:23\n",
      }),
    ]).toStrictEqual([
      { kind: "failed", detail: "1 failed: cart adds item 1: expected 3 to be 2" },
      { kind: "broken", detail: "vitest exited 1 with no failed test: Error: boom" },
    ]);
  });
});

const misuses = [
  "export const ok = 1;",
  "// @ts-expect-error (a) a total is a number",
  'export const total: number = "3";',
  "// @ts-expect-error (b) a name is a string",
  "export const name: string = 3;",
].join("\n");
const read = (file: string) => (file === "test/misuses.ts" ? misuses : undefined);
const errors = (...lines: ReadonlyArray<string>) => ({
  code: lines.length === 0 ? 0 : 2,
  output: lines
    .map((line) => `${line}: error TS2578: Unused '@ts-expect-error' directive.`)
    .join("\n"),
});

describe("typecheckVerdict", () => {
  const pinned = (...lines: ReadonlyArray<string>) => ({ typecheck: "test/misuses.ts", lines });

  it.each([
    ["an error on its one pinned line", "failed", pinned("(a) a total"), ["test/misuses.ts(2,1)"]],
    [
      "errors on each of its pinned lines",
      "failed",
      pinned("(a) a total", "(b) a name"),
      ["test/misuses.ts(2,1)", "test/misuses.ts(4,1)"],
    ],
    [
      "an error on only one of its pinned lines",
      "broken",
      pinned("(a) a total", "(b) a name"),
      ["test/misuses.ts(2,1)"],
    ],
    [
      "errors on other lines of its file",
      "broken",
      pinned("(a) a total"),
      ["test/misuses.ts(4,1)", "test/misuses.ts(5,8)"],
    ],
    ["an error in another file", "broken", pinned("(a) a total"), ["src/plugin.ts(2,1)"]],
    ["no error", "passed", pinned("(a) a total"), []],
    [
      "an error under its directory",
      "failed",
      { typecheck: "src", lines: [] },
      ["src/plugin.ts(9,3)"],
    ],
    [
      "an error in a directory that only starts like its own",
      "broken",
      { typecheck: "src", lines: [] },
      ["src-old/plugin.ts(9,3)"],
    ],
  ])("reads %s as %s", (_, kind, catcher, lines) => {
    expect(typecheckVerdict(catcher, errors(...lines), read).kind).toBe(kind);
  });
});
