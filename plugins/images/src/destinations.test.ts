import { expect, it } from "@effect/vitest";
import { ImageHash } from "@usepico/images/api";
import { destinations } from "@usepico/images/destinations";
import { parse } from "@usepico/markdown-ui/testing";
import { SessionId } from "@usepico/transcript/api";

// Each markdown text with the destinations of the images it shows.
const corpus: ReadonlyArray<readonly [markdown: string, shown: ReadonlyArray<string>]> = [
  ["![a](/a.png)", ["/a.png"]],
  ["one ![a](/a.png) two ![b](/b.png) again ![a](/a.png)", ["/a.png", "/b.png"]],
  ['![a](/a.png "a title")', ["/a.png"]],
  ["![a][shot] ![shot] ![none][gone]\n\n[shot]: /ref.png", ["/ref.png"]],
  ["![a](</my shots/a.png>)", ["/my shots/a.png"]],
  ["![a](/my shots/a.png)", []],
  ["![a](/my%20shots/a.png)", ["/my%20shots/a.png"]],
  ["![a](/a\\_b\\(1\\).png) ![b](/b(2).png)", ["/a_b(1).png", "/b(2).png"]],
  ["![a](/a&amp;b&#32;&copy;.png) ![b](/a&ampb.png)", ["/a&b \u00a9.png", "/a&ampb.png"]],
  ["\\![a](/a.png)", []],
  ["![](/empty.png) ![]()", ["/empty.png", ""]],
  ["- one\n- ![a](/item.png)\n\n  1. ![b](/deep.png)", ["/item.png", "/deep.png"]],
  ["- [x] ![a](/task.png)", ["/task.png"]],
  ["> quoted ![a](/quote.png)\n> > ![b](/deeper.png)", ["/quote.png", "/deeper.png"]],
  ["| ![h](/head.png) | b |\n|-|-|\n| a | ![c](/cell.png) |", ["/head.png", "/cell.png"]],
  ["| a | b |\n|-|-|\n| `x | ![c](/split.png)` |", ["/split.png"]],
  ["[![a](/linked.png)](https://example.com)", ["/linked.png"]],
  ["**bold ![a](/b.png)** *![b](/i.png)* ~~![c](/d.png)~~", ["/b.png", "/i.png", "/d.png"]],
  ["# Title ![a](/h1.png)\n\nUnder ![b](/h2.png)\n===", ["/h1.png", "/h2.png"]],
  ["![out ![in](/in.png)](/out.png)", ["/out.png"]],
  ["![out [![in](/in.png)](/x)](/out.png) ![in](/in.png)", ["/out.png", "/in.png"]],
  ["```md\n![a](/fence.png)\n```", []],
  ["text\n\n    ![a](/indented.png)", []],
  ["`![a](/code.png)` and ``![b](/code.png)``", []],
  ['<img src="/tag.png">\n\n<div>\n![a](/html.png)\n</div>', []],
  ["inline <b>![a](/between.png)</b>", ["/between.png"]],
  [
    "![a](https://example.com/a.png) ![b](data:image/png;base64,AA==)",
    ["https://example.com/a.png", "data:image/png;base64,AA=="],
  ],
  ["![a](~/a.png) ![b](./b.png) ![c](../c.png)", ["~/a.png", "./b.png", "../c.png"]],
];

const image = {
  session: SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR"),
  hash: ImageHash.make("a".repeat(64)),
  mime: "image/png",
  width: 1,
  height: 1,
} as const;

// The destinations pico/markdown-ui shows an image for when it gets a reference for each given path.
const drawnFor = (markdown: string, paths: ReadonlyArray<string>) => {
  const drawn = new Set<string>();
  const visit = (value: unknown): void => {
    if (typeof value !== "object" || value === null) return;
    if ("kind" in value && value.kind === "image" && "href" in value) drawn.add(String(value.href));
    for (const each of Object.values(value)) visit(each);
  };
  visit(
    parse(
      markdown,
      paths.map((path) => ({ path, ...image })),
    ),
  );
  return [...drawn];
};

it("finds the images pico/markdown-ui shows for a text, and no other", () => {
  const written = "in fence indented code html tag gone".split(" ").map((name) => `/${name}.png`);
  const candidates = [...new Set([...corpus.flatMap(([, paths]) => paths), ...written])];
  const expected = Object.fromEntries(corpus);
  const each = (find: (markdown: string) => ReadonlyArray<string>) =>
    Object.fromEntries(corpus.map(([markdown]) => [markdown, find(markdown)]));
  expect(each(destinations)).toStrictEqual(expected);
  expect(each((markdown) => drawnFor(markdown, candidates))).toStrictEqual(expected);
});
