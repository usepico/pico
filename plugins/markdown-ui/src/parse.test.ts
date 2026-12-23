import { describe, expect, it } from "@effect/vitest";
import { parse, parsed } from "@usepico/markdown-ui/parse";

const text = (value: string) => ({ kind: "text", text: value });
const block = (key: string, name: string, data: unknown) => ({
  key,
  type: `pico/markdown-ui/${name}`,
  data,
});
const paragraph = (key: string, ...children: ReadonlyArray<unknown>) =>
  block(key, "paragraph", { children });

describe("parse", () => {
  it("turns each top-level block into a block of markdown-ui's type, keyed by its index in the level", () => {
    expect(
      parse(
        "# Plan\n\n- a\n- b\n\n| x | y |\n|:-|-:|\n| 1 | 2 |\n\n```ts extra words\nconst n = 1\n```\n\n---",
      ),
    ).toStrictEqual([
      block("0", "heading", { level: 1, children: [text("Plan")] }),
      block("1", "list", {
        ordered: false,
        start: null,
        items: [
          { checked: null, children: [paragraph("0", text("a"))] },
          { checked: null, children: [paragraph("0", text("b"))] },
        ],
      }),
      block("2", "table", {
        align: ["left", "right"],
        header: [[text("x")], [text("y")]],
        rows: [[[text("1")], [text("2")]]],
      }),
      block("3", "code", { lang: "ts", text: "const n = 1" }),
      block("4", "rule", {}),
    ]);
  });

  it('gives a fence that names no language the lang ""', () => {
    expect(parse("```\nplain\n```")).toStrictEqual([
      block("0", "code", { lang: "", text: "plain" }),
    ]);
  });

  it("keeps the blocks of a list item and a blockquote as levels of their own, with tasks checked or not and an ordered list's start", () => {
    expect(
      parse(
        "3. one\n\n   > quoted\n   > ```tree\n   > - a\n   > ```\n4. two\n\n- [x] done\n- [ ] open",
      ),
    ).toStrictEqual([
      block("0", "list", {
        ordered: true,
        start: 3,
        items: [
          {
            checked: null,
            children: [
              paragraph("0", text("one")),
              block("1", "blockquote", {
                children: [
                  paragraph("0", text("quoted")),
                  block("1", "code", { lang: "tree", text: "- a" }),
                ],
              }),
            ],
          },
          { checked: null, children: [paragraph("0", text("two"))] },
        ],
      }),
      block("1", "list", {
        ordered: false,
        start: null,
        items: [
          { checked: true, children: [paragraph("0", text("done"))] },
          { checked: false, children: [paragraph("0", text("open"))] },
        ],
      }),
    ]);
  });

  it("parses strong, em, del, code spans, line breaks and links inline, keeping a code span's text as written and decoding entities in the rest", () => {
    expect(
      parse(
        "**b** *i* ~~d~~ `a < b &amp; c` &amp; &copy; &#x41;\\&lt;\nnext [web](https://example.com) [mail](mailto:a@b.c) [file](./x.md) [part](#x) ![pic](https://example.com/p.png)",
      ),
    ).toStrictEqual([
      paragraph(
        "0",
        { kind: "strong", children: [text("b")] },
        text(" "),
        { kind: "em", children: [text("i")] },
        text(" "),
        { kind: "del", children: [text("d")] },
        text(" "),
        { kind: "code", text: "a < b &amp; c" },
        text(" & \u00a9 A&lt;"),
        { kind: "break" },
        text("next "),
        { kind: "link", href: "https://example.com", children: [text("web")] },
        text(" "),
        { kind: "link", href: "mailto:a@b.c", children: [text("mail")] },
        text(" "),
        { kind: "link", href: "./x.md", children: [text("file")] },
        text(" "),
        { kind: "link", href: "#x", children: [text("part")] },
        text(" "),
        { kind: "link", href: "https://example.com/p.png", children: [text("pic")] },
      ),
    ]);
  });

  it("keeps a link to a target of any scheme as a link to its decoded target, for the view to decide what it opens", () => {
    const link = (href: string, label: string) => ({
      kind: "link",
      href,
      children: [text(label)],
    });
    expect(
      parse(
        "[a](javascript:alert(1)) [b](java&#x09;script:alert(1)) [c](data:text/html,x) [d](file:///etc/hosts) [e](src/app.ts:12)",
      ),
    ).toStrictEqual([
      paragraph(
        "0",
        link("javascript:alert(1)", "a"),
        text(" "),
        link("java\tscript:alert(1)", "b"),
        text(" "),
        link("data:text/html,x", "c"),
        text(" "),
        link("file:///etc/hosts", "d"),
        text(" "),
        link("src/app.ts:12", "e"),
      ),
    ]);
  });

  it("labels an image's link with the plain text of its alt, its entities decoded and its escapes and formatting gone", () => {
    expect(parse("![*hello* &copy; \\*x\\* `y`](https://example.com/p.png)")).toStrictEqual([
      paragraph("0", {
        kind: "link",
        href: "https://example.com/p.png",
        children: [text("hello \u00a9 *x* y")],
      }),
    ]);
  });

  it("keeps the blank lines that end a fence", () => {
    expect(parse("```\nfoo\n\n\n```")).toStrictEqual([
      block("0", "code", { lang: "", text: "foo\n\n" }),
    ]);
  });

  it("shows HTML as its text", () => {
    expect(parse("<div>\nblock\n</div>\n\ninline <b>tag</b>")).toStrictEqual([
      block("0", "html-as-text", { text: "<div>\nblock\n</div>" }),
      paragraph("1", text("inline <b>tag</b>")),
    ]);
  });

  it("parses an empty text into no blocks", () => {
    expect(parse("")).toStrictEqual([]);
  });
});

describe("parsed", () => {
  it("answers the blocks it parsed before for a text among the last 500 it parsed, and parses a text again once 500 others came after it", () => {
    const first = parsed("# kept");
    expect(parsed("# kept")).toBe(first);
    for (let n = 0; n < 499; n++) parsed(`text ${n}`);
    expect(parsed("# kept")).toBe(first);
    for (let n = 0; n < 500; n++) parsed(`other ${n}`);
    const again = parsed("# kept");
    expect(again).not.toBe(first);
    expect(again).toStrictEqual(first);
  });
});
