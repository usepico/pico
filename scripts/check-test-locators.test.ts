import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { checkTestLocators } from "./check-test-locators.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const check = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "check-test-locators-"));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return checkTestLocators(root, Object.keys(files));
};

const exempt = "scripts/test-locators-exempt.txt";
const slow = "plugins/a/src/page.large.test.ts";

it("rejects a position pick in a slow test, with its file and line and what to use instead", () => {
  const problems = check({
    [slow]: `const rows = page.locator("li");\nawait rows.nth(0).click();\n`,
  });
  expect(problems).toEqual([
    expect.stringMatching(
      /^plugins\/a\/src\/page\.large\.test\.ts:2 picks an element by position with \.nth\(\.\.\.\); use a test id instead: page\.getByTestId\(".+"\).*\.filter\(\{ hasText.*allInnerTexts\(\)/u,
    ),
  ]);
});

it("rejects first() and last() without an argument and nth() with any", () => {
  const problems = check({
    [slow]: `a.first();\nb.last();\nc.nth(2);\nd.nth(-1);\n`,
  });
  expect(problems.map((problem) => problem.split(" ")[0])).toEqual([
    `${slow}:1`,
    `${slow}:2`,
    `${slow}:3`,
    `${slow}:4`,
  ]);
});

it("rejects positional CSS in the selector of locator and of the page queries", () => {
  const selectors = [
    'page.locator("li:first-child")',
    'page.locator("ul > li:last-child")',
    "page.locator(`li:nth-child(${n})`)",
    'page.locator("li:nth-last-child(2)")',
    'page.locator("li:nth-of-type(2)")',
    'page.locator("li:first-of-type")',
    'page.locator("li:nth-match(:text(x), 2)")',
    'page.locator("li >> nth=0")',
    'page.locator("xpath=..")',
    'page.locator("..")',
    'page.locator("//li")',
    "page?.locator(`li:last-child`)",
    'document.querySelector("tr:last-child")',
    'document.querySelectorAll("li:nth-child(2n)")',
    'page.waitForSelector("li:first-child")',
    'element.closest("li:first-child")',
  ];
  for (const selector of selectors)
    expect(check({ [slow]: `${selector};\n` }), selector).toEqual([
      expect.stringContaining(`${slow}:1 picks an element by position or page structure`),
    ]);
});

it("rejects a position pick through an optional call", () => {
  expect(
    check({ [slow]: "rows?.first();\nrows?.nth(1);\npage?.locator('li:last-child');\n" }),
  ).toHaveLength(3);
});

it("passes selectors without position and CSS text that no locator reads", () => {
  expect(
    check({
      [slow]: [
        'page.locator("li[data-session]");',
        'page.locator("button:not(:disabled)");',
        'page.getByTestId("a/row").filter({ hasText: "x" });',
        'page.getByText("li:first-child");',
        'const css = "li:first-child { color: red }";',
        "const fixture = `ul > li:last-child {}`;",
        "xs.firstChild;",
        "_.first(xs); _.last(xs, 2);",
        'rows.at(0); Option.first(xs); locator.filter({ hasText: "last()" });',
      ].join("\n"),
    }),
  ).toEqual([]);
});

it("passes Effect's Array.last, Array.nth and Stream.first, which take the collection", () => {
  expect(
    check({
      [slow]: [
        'import * as Array from "effect/Array";',
        'import * as Stream from "effect/Stream";',
        "Array.last(xs); Array.nth(xs, 1); Array.nth(1); Stream.first(s); Array.first();",
      ].join("\n"),
    }),
  ).toEqual([]);
});

it("reads a helper under a test/ dir that a slow test imports, and no other file", () => {
  const files = {
    [slow]: `import { open } from "../test/open.ts";\nimport { x } from "./product.ts";\n`,
    "plugins/a/test/open.ts": `import { deep } from "./deep.ts";\nexport const open = () => page.locator("li").first();\n`,
    "plugins/a/test/deep.ts": `export const deep = () => page.locator("li").last();\n`,
    [slow.replace("page", "bare")]: `import { bare } from "../test/bare";\n`,
    "plugins/a/test/bare.ts": `export const bare = () => page.locator("li").first();\n`,
    "plugins/a/test/unused.ts": `export const unused = () => page.locator("li").nth(1);\n`,
    "plugins/a/src/product.ts": `export const x = rows.first();\n`,
    "plugins/a/src/fast.test.ts": `rows.first();\n`,
    "plugins/a/src/other.ts": `export const x = rows.first();\n`,
  };
  expect(check(files).map((problem) => problem.split(" ")[0])).toEqual([
    "plugins/a/test/open.ts:2",
    "plugins/a/test/deep.ts:1",
    "plugins/a/test/bare.ts:1",
  ]);
});

it("skips the files listed in the exempt list, also one that does not exist yet", () => {
  const files = {
    [slow]: `import { open } from "../test/open.ts";\nrows.first();\n`,
    "plugins/a/test/open.ts": `rows.nth(1);\n`,
    "plugins/a/src/other.large.test.ts": `rows.last();\n`,
  };
  expect(check(files)).toHaveLength(3);
  expect(
    check({
      ...files,
      [exempt]: `# files that still pick by position\n${slow}\nplugins/a/test/open.ts\nplugins/b/src/new.large.test.ts\n`,
    }),
  ).toEqual([expect.stringContaining("plugins/a/src/other.large.test.ts:1")]);
});
