import { describe, expect, it } from "@effect/vitest";
import { type Entry, SessionId, Seq } from "@usepico/transcript/api";
import { writeMention } from "@usepico/mentions/api";
import { titleIn, titleOf } from "./api.ts";

const marker = (label: string) =>
  writeMention({ label, type: "pico/skills/skill", id: "/home/ana/skills/code-review/SKILL.md" });

const mention = (label: string, id = "%2Fhome%2Fana%2Fskills%2Fcode-review%2FSKILL.md") =>
  `[${label}](mention:pico/skills/skill?id=${id})`;

describe("titleOf", () => {
  it("reads Markdown as it is shown", () => {
    const read: ReadonlyArray<readonly [string, string]> = [
      [`run ${mention("@code-review")} first`, "run @code-review first"],
      ["# Fix the **login** page", "Fix the login page"],
      ["*Done now.*", "Done now."],
      ["*important* point", "important point"],
      ["see <mailto:a@b.c> now", "see mailto:a@b.c now"],
      ["see <https://a.b/c> now", "see https://a.b/c now"],
      ["## Fix it ##", "Fix it"],
      ["# C#", "C#"],
      ["- fix login", "fix login"],
      ["1. fix login", "fix login"],
      ["1) fix login", "fix login"],
      ["> fix login", "fix login"],
      ["> - 3. # fix login", "fix login"],
      ["- [ ] fix login", "fix login"],
      ["* [x] fix login", "fix login"],
      ["```ts\nconst a = 1\n```", "const a = 1"],
      ["```ts\n\n  const a = 1\n```", "const a = 1"],
      ["```\n**x**\n```", "**x**"],
      ["~~~\n~~~\nthen text", "then text"],
      ["```\n```js\ntext", "```js"],
      ["````\n```\ntext", "```"],
      ["```x``` and more", "x and more"],
      ["![](u)\nthen text", "then text"],
      ["fix **login**page", "fix loginpage"],
      ["see [a](u)[b](v)", "see a[b](v)"],
      ["fix ~~a~~b", "fix ab"],
      ["- [ ]\nreal", "real"],
      [`\\${mention("@code-review")} please`, "\\@code-review please"],
      [`*a \\${marker("b*")} c*`, "a \\@b* c"],
      [`[x \\${mention("@y")}](u) z`, "x \\@y z"],
      ['say "quoted *star*"', 'say "quoted star"'],
      ["say '*a* b' now", "say 'a b' now"],
      ["> ```ts\n> const a = 1\n> ```", "const a = 1"],
      ["> ```\n> ```\nwhy", "why"],
      ["> ```py\n> >>> print(1)\n> ```", ">>> print(1)"],
      ["- > ```\n  > const a = 1", "const a = 1"],
      ["> > ```\n> > x\n> > ```\nwhy", "x"],
      ["use `a\\b` and [a\\*b](u)", "use a\\b and a*b"],
      ["`a``b` c", "a``b c"],
      ["see [the docs](https://example.com/a) and `bun test`", "see the docs and bun test"],
      ['see [the docs](https://example.com/a "the title") now', "see the docs now"],
      ["see [docs](https://en.wikipedia.org/wiki/Foo_(bar)) now", "see docs now"],
      ["see [docs](<a b>) now", "see docs now"],
      ["see [a\\]b](u) now", "see a]b now"],
      ["see [a\\b](u) now", "see a\\b now"],
      ["see [**bold** `code`](u) now", "see bold code now"],
      ["![shot](/tmp/a.png) what is this", "shot what is this"],
      ["see <https://example.com/a> now", "see https://example.com/a now"],
      ["修复**登录**页面", "修复登录页面"],
      ["**Note:**fix it", "Note:fix it"],
      ["a ~~b *c* d~~ e **f**", "a b c d e f"],
      ["``a`b`` and `` `c` ``", "a`b and `c`"],
      [`${mention("@a\\_b")} now`, "@a\\_b now"],
      [mention("@one%0Atwo%0Dthree"), "@one two three"],
      [
        `open ${mention("@%5Bid%5D.tsx")} and ${mention("@100%25.md")}`,
        "open @[id].tsx and @100%.md",
      ],
      [`[@a \\${marker("notes.md")}`, "[@a \\@notes.md"],
      ["[a\\nb](https://x.y) z", "a\\nb z"],
      ["# Fix it\nthen ship", "Fix it"],
      ["\n\n- first\n- second", "first"],
      ["---\n\nship it", "ship it"],
      ["> first\n>\n> second", "first"],
      ["#\n- \n> >\nreal text", "real text"],
    ];
    for (const [text, title] of read) expect(titleOf({ text }), text).toBe(title);
  });

  it("keeps what a person typed as plain text as typed", () => {
    for (const text of [
      "find . -name '*test*'",
      'grep -r "*todo*" src',
      "edit __init__.py",
      "rename my_long_name",
      "2 * 3 * 4",
      "x * y*",
      "2*3*4",
      "f(*args, **kwargs)",
      "src/**/*.ts and test/**/*.ts",
      "*.ts and *.js files",
      "*.ts or src/*.js",
      "*a or b*/c",
      "see src/*x* b",
      "a*b c*",
      "*/x y*",
      "*a b**",
      "**/*.ts files",
      "ends with a backslash \\",
      "*x a*b y",
      "****a****",
      "~a~ b",
      "~ not a fence\nthen text",
      "fix #482 in C#",
      "#hashtag",
      "####### seven",
      "2024. was a year",
      "[ ] todo",
      "use Array<string>",
      "why is <div> here",
      "R&D **now",
      "https://github.com/acme/app/pull/553 review",
      "| a | b |\n|---|---|",
      "[a](b",
      "[docs] and [a][b]",
      "C:\\Users\\x and a\\*b and a\\_b",
      "grep -E '\\[ERROR\\]' app.log",
      "find . -name \\*.ts",
      "\\d+\\.\\d",
      "grep '\\.ts$'",
      "\\\\server\\share",
      "use foo[0](x) then fix it",
      "auto f = [](x) { return x; }",
      "[](u)\nthen text",
      "/^\\s*(.*)\\s*$/",
      "[a-z]* or [0-9]*",
      "2**3**4",
      "a \\*b* c",
      "[docs][b](v) and more",
      "[a-z]*foo* here",
      "call (a)*b* now",
      "a \\\\*b* c",
      "**\nship it",
      "--\nship it",
      ">>> import os",
      "see *.a b* c",
      "see *-flag* now",
      "see *a *b y",
      "see *a/* b",
      "call a<https://x.y> now",
      "git add *.config.*",
      "Please inspect *.test.* files",
      "see *test.* now",
      "see *-test.* now",
      "see *_test.ts* now",
      "fn parse<Item:FromStr>(input: &str)",
      "run foo_[0](x) now",
      "check foo[**bar**](x) now",
      "check foo[](x) now",
    ])
      expect(titleOf({ text }), text).toBe(text.split("\n")[0]);
  });

  it("shows a mention's label as written, not as Markdown", () => {
    for (const label of ["*docs*", "`a`", "a[b]c", "a\\b", "**a", "~~x~~", "_a_"])
      expect(titleOf({ text: `see ${marker(label)} now` }), label).toBe(`see @${label} now`);
    expect(titleOf({ text: marker("one\ntwo\rthree") })).toBe("@one two three");
    expect(titleOf({ text: `[[[[[[[[[[${"[".repeat(300)}${marker("m")}` })).toBe(
      `${"[".repeat(310)}@m`,
    );
    expect(titleOf({ text: `foo${marker("m")}bar` })).toBe("foo@mbar");
    expect(titleOf({ text: `*a ${marker("b*")} c*` })).toBe("a @b* c");
    expect(titleOf({ text: `\`${marker("c")}\`` })).toBe(marker("c"));
  });

  it("keeps the raw first line of a message that is only marks", () => {
    expect(titleOf({ text: "---" })).toBe("---");
    expect(titleOf({ text: "\n  ***  " })).toBe("***");
    expect(titleOf({ text: "```\n```" })).toBe("```");
    expect(titleOf({ text: "**" })).toBe("**");
    expect(titleOf({ text: "> 1." })).toBe("> 1.");
  });

  it("cleans before it cuts, also a mention with a long id", () => {
    const long = mention("@code-review", "x".repeat(1_200));
    const title = titleOf({ text: `${long} ${"a".repeat(1_100)}` }) ?? "";
    expect(title).toMatch(/^@code-review a+$/u);
    expect(title.length).toBeGreaterThan(700);
    expect(titleOf({ text: `${long} tail` })).toBe("@code-review tail");
  });

  it("keeps a mention whose end lies past the first 20,000 characters of its line as typed", () => {
    const text = mention("@code-review", "x".repeat(25_000));
    expect(titleOf({ text })).toBe(text.slice(0, 1_000));
  });

  it("cleans 12 levels of nested links and leaves the deeper ones as typed", () => {
    expect(titleOf({ text: `${"[".repeat(20)}x${"](u)".repeat(20)}` })).toBe(
      `${"[".repeat(8)}x${"](u)".repeat(8)}`,
    );
  });

  it("names a message whose first line is hostile or a megabyte long, without a long wait", () => {
    const started = performance.now();
    for (const text of [
      "[".repeat(100_000),
      "*".repeat(100_000),
      "![".repeat(50_000),
      "[a](".repeat(25_000),
      "[a](x ".repeat(25_000),
      "*a ".repeat(33_000),
      "~~a ".repeat(25_000),
      "`a ".repeat(33_000),
      "> ".repeat(50_000),
      "- ".repeat(50_000),
      "`".repeat(100_000),
      "<".repeat(100_000),
      `${"  ".repeat(4_000)}- x`,
      `${"\n".repeat(1_000_000)}x`,
    ])
      expect(titleOf({ text })).not.toBeNull();
    expect(titleOf({ text: `${"a **b** ".repeat(150_000)}` })?.slice(0, 5)).toBe("a b a");
    expect(performance.now() - started).toBeLessThan(1_500);
  });

  it("drops half a character where the first 20,000 characters end", () => {
    expect(titleOf({ text: `[k](${"u".repeat(19_994)})🔑` })).toBe("k");
  });

  it("is the first line that has text, without the spaces around it", () => {
    expect(titleOf({ text: "\n  Add a dark mode \r\nwith a toggle", images: [] })).toBe(
      "Add a dark mode",
    );
    expect(titleOf({ text: "修复登录 🔑\u2028later" })).toBe("修复登录 🔑");
  });

  it("counts the images of an input without text, and is null without either", () => {
    expect(titleOf({ text: "  ", images: ["a"] })).toBe("1 image");
    expect(titleOf({ text: "", images: ["a", "b"] })).toBe("2 images");
    expect(titleOf({ text: " \n", images: [] })).toBeNull();
    expect(titleOf({ text: "" })).toBeNull();
  });

  it("keeps the first 1,000 characters of a line of letters, and all of a line that has no more", () => {
    const line = "abcdefghij".repeat(100);
    expect(titleOf({ text: line })).toBe(line);
    expect(titleOf({ text: `${line}k` })).toBe(line);
  });

  it("keeps a line of 300 characters whole and cuts a megabyte between two characters", () => {
    const line = "🔑".repeat(300);
    expect(titleOf({ text: line })).toBe(line);
    const family = "👨‍👩‍👧‍👦";
    const title = titleOf({ text: family.repeat(90_000) }) ?? "";
    expect(title.length).toBeLessThan(5_000);
    expect(title.replaceAll(family, "")).toBe("");
    expect(titleOf({ text: `a${"\u0301".repeat(9_000)}` })).not.toBe("");
  });

  it("cuts a first character that is longer than a title between two code points", () => {
    for (const start of ["👨", "👩‍👨"]) {
      const title = titleOf({ text: `${start}${"\u200d👨".repeat(9_000)}` }) ?? "";
      expect(title.length).toBeGreaterThan(300);
      expect(title.length).toBeLessThan(5_000);
      expect(title.isWellFormed()).toBe(true);
    }
  });
});

const entry = (kind: string, data: Entry["data"], seq: number): Entry => ({
  seq: Seq.make(seq),
  session: SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR"),
  at: 0,
  kind,
  key: null,
  data,
});

const said = (text: string, seq: number, notice?: true) =>
  entry("input", { from: "acme/notes", text, ...(notice === undefined ? {} : { notice }) }, seq);

describe("titleIn", () => {
  it("is the title of the first input that is not a notice, whatever entries and later inputs come", () => {
    expect(
      titleIn([
        entry("model", { _tag: "Model" }, 1),
        said("Job 7 is done", 2, true),
        entry("tool-result", { text: "Fix the login" }, 3),
        said("Add a dark mode\nwith a toggle", 4),
        said("Fix the login", 5),
      ]),
    ).toBe("Add a dark mode");
  });

  it("passes over a notice the outline cut to its first line, which has no text", () => {
    expect(
      titleIn([
        entry("input", { from: "pico/jobs", notice: true, firstLine: "Job 7 is done" }, 1),
        said("Fix the login", 2),
      ]),
    ).toBe("Fix the login");
  });

  it("is null when the input that decides cannot be read, even if a later one can", () => {
    expect(titleIn([entry("input", "not an input", 1), said("Fix the login", 2)])).toBeNull();
    expect(titleIn([said("  ", 1)])).toBeNull();
  });

  it("is undefined while no input decides, which is also when there is no input", () => {
    expect(titleIn([])).toBeUndefined();
    expect(titleIn([entry("model", {}, 1), said("Job 7 is done", 2, true)])).toBeUndefined();
  });

  it("is the stored title, before the first input and whatever inputs come after it", () => {
    const stored = (title: string, seq: number) => entry("title", { title }, seq);
    expect(titleIn([said("Fix the login", 1), stored("Login timeouts", 2)])).toBe("Login timeouts");
    expect(titleIn([stored("Login timeouts", 1), said("Fix the login", 2)])).toBe("Login timeouts");
    expect(titleIn([stored("Login timeouts", 1)])).toBe("Login timeouts");
  });

  it("is the first line when the stored title cannot be read", () => {
    expect(titleIn([said("Fix the login", 1), entry("title", { name: "x" }, 2)])).toBe(
      "Fix the login",
    );
    expect(titleIn([said("Fix the login", 1), entry("title", { title: " " }, 2)])).toBe(
      "Fix the login",
    );
  });
});
