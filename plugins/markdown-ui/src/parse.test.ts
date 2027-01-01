import { describe, expect, it } from "@effect/vitest";
import { ActionName } from "@usepico/kernel-api";
import { parse, parsed } from "@usepico/markdown-ui/parse";

const frame = ActionName.make("acme/frame-ui/frame");
const at = (path: string, mark = "a") => ({ path, type: frame, data: mark });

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

  it("gives an image with a local destination and no embed of its own the local embed type with its destination and the base, and leaves a web address, another scheme and a host after // as links", () => {
    const local = (href: string, alt: string, base: string | null = "/w/docs") => ({
      kind: "embed",
      href,
      alt,
      type: frame,
      data: { href, base },
    });
    const link = (href: string, alt: string) => ({
      kind: "link",
      href,
      children: [text(alt)],
    });
    expect(
      parse(
        "![a](img/a.png) ![b](/abs/b.png) ![c](~/c.png) ![d](https://x.test/d.png) ![e](data:image/png;base64,AA) ![f](//x.test/f.png) ![g](named.png) ![h](#top) ![i]()",
        [at("named.png", "named")],
        { type: frame, base: "/w/docs" },
      ),
    ).toStrictEqual([
      paragraph(
        "0",
        local("img/a.png", "a"),
        text(" "),
        local("/abs/b.png", "b"),
        text(" "),
        local("~/c.png", "c"),
        text(" "),
        link("https://x.test/d.png", "d"),
        text(" "),
        link("data:image/png;base64,AA", "e"),
        text(" "),
        link("//x.test/f.png", "f"),
        text(" "),
        { kind: "embed", href: "named.png", alt: "g", type: frame, data: "named" },
        text(" "),
        link("#top", "h"),
        text(" "),
        link("", "i"),
      ),
    ]);
    expect(parse("![a](a.png)", [], { type: frame, base: null })).toStrictEqual([
      paragraph("0", local("a.png", "a", null)),
    ]);
    expect(
      parse("![](a.png) ![](named.png)", [at("named.png", "named")], { type: frame, base: null }),
    ).toStrictEqual([
      paragraph("0", local("a.png", "", null), text(" "), {
        kind: "embed",
        href: "named.png",
        alt: "named.png",
        type: frame,
        data: "named",
      }),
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

  it("puts each image that has a reference where the markdown has it, inside a list item, a table cell, a heading, emphasis and a link too, with the plain text of its alt or else its destination, and leaves an image without one a link", () => {
    const image = (href: string, alt: string, mark = "a") => ({
      kind: "embed",
      href,
      alt,
      type: frame,
      data: mark,
    });
    expect(
      parse(
        [
          "# ![h](/a.png)",
          "one ![*shot* &amp;](/a.png) two ![](</b c.png>) three ![web](https://example.com/a.png)",
          "- ![item](/a.png)",
          "| ![head](/a.png) |\n|-|\n| ![cell](/b&#32;c.png) |",
          "**[see ![in](/a.png)](https://example.com)**",
          "![out ![nested](/a.png)](/none.png)",
          "`![code](/a.png)`",
        ].join("\n\n"),
        [at("/a.png"), at("/b c.png", "b"), at("https://example.com/a.png")],
      ),
    ).toStrictEqual([
      block("0", "heading", { level: 1, children: [image("/a.png", "h")] }),
      paragraph(
        "1",
        text("one "),
        image("/a.png", "shot &"),
        text(" two "),
        image("/b c.png", "/b c.png", "b"),
        text(" three "),
        image("https://example.com/a.png", "web"),
      ),
      block("2", "list", {
        ordered: false,
        start: null,
        items: [{ checked: null, children: [paragraph("0", image("/a.png", "item"))] }],
      }),
      block("3", "table", {
        align: [null],
        header: [[image("/a.png", "head")]],
        rows: [[[image("/b c.png", "cell", "b")]]],
      }),
      paragraph("4", {
        kind: "strong",
        children: [
          {
            kind: "link",
            href: "https://example.com",
            children: [text("see "), image("/a.png", "in")],
          },
        ],
      }),
      paragraph("5", { kind: "link", href: "/none.png", children: [text("out nested")] }),
      paragraph("6", { kind: "code", text: "![code](/a.png)" }),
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

  it("keeps the newest text however long, and drops an older one once the texts kept pass 2 million characters", () => {
    const long = (mark: string) => `${mark}\n\n${"word ".repeat(300_000)}`;
    const first = parsed(long("first"));
    expect(parsed(long("first"))).toBe(first);
    parsed(long("second"));
    expect(parsed(long("first"))).not.toBe(first);
  });

  it("keeps the newest text when it alone is over 2 million characters, until another text comes", () => {
    const huge = (mark: string) => `${mark}\n\n${"word ".repeat(450_000)}`;
    const first = parsed(huge("first"));
    expect(parsed(huge("first"))).toBe(first);
    parsed(huge("second"));
    expect(parsed(huge("first"))).not.toBe(first);
  });

  it("counts a text once toward the 2 million characters however often it is read", () => {
    const long = (mark: string) => `${mark}\n\n${"word ".repeat(120_000)}`;
    const first = parsed(long("first"));
    for (let n = 0; n < 4; n++) parsed(long("first"));
    const second = parsed(long("second"));
    expect(parsed(long("first"))).toBe(first);
    expect(parsed(long("second"))).toBe(second);
  });

  it("stops counting a text toward the 2 million characters once it is dropped", () => {
    const long = (mark: string) => `${mark}\n\n${"word ".repeat(180_000)}`;
    parsed(long("first"));
    parsed(long("second"));
    const third = parsed(long("third"));
    const second = parsed(long("second"));
    expect(parsed(long("third"))).toBe(third);
    expect(parsed(long("second"))).toBe(second);
  });

  it("parses a text again when it comes with other images", () => {
    const said = "![shot](/a.png)";
    const link = parse(said);
    const withA = parse(said, [at("/a.png", "a")]);
    const withB = parse(said, [at("/a.png", "b")]);
    expect(parsed(said)).toStrictEqual(link);
    expect(parsed(said, [at("/a.png", "a")])).toStrictEqual(withA);
    expect(parsed(said, [at("/a.png", "b")])).toStrictEqual(withB);
    expect(new Set([link, withA, withB].map((blocks) => JSON.stringify(blocks))).size).toBe(3);
  });
});
