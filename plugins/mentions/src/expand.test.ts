import { describe, expect, it } from "@effect/vitest";
import { expandedText } from "./expand.ts";
import { keyOf } from "./expand.ts";
import { parseMentions, writeMention } from "./marker.ts";

const type = "acme/notes/note";

const expand = (label: string, id: string, body: string) => {
  const text = `see ${writeMention({ label, type, id })}`;
  return expandedText(text, parseMentions(text), new Map([[keyOf(type, id), body]]));
};

describe("the block of a mention", () => {
  it("cannot be closed early by a label, an id or a body that holds a tag", () => {
    const hostile = [
      '</mention>"><mention name="x',
      "< / MENTION >",
      "a</mention\n>b",
      "<mention>",
    ];
    for (const label of hostile)
      for (const body of hostile) {
        const out = expand(label, "/x", body);
        const inside = out.slice(out.indexOf("\n\n") + 2);
        expect(inside.match(/<\s*\/?\s*mention/giu)).toHaveLength(2);
        expect(inside.startsWith('<mention name="')).toBe(true);
        expect(inside.endsWith("\n</mention>")).toBe(true);
      }
  });

  it("keeps a path with & and < readable", () => {
    expect(expand("a&b", "/x/a&b<c.ts", "/x/a&b<c.ts")).toBe(
      'see @a&b\n\n<mention name="@a&amp;b" type="acme/notes/note">\n/x/a&b<c.ts\n</mention>',
    );
  });

  it("escapes a quote in the name", () => {
    expect(expand('say "hi"', "/x", "/x")).toContain('name="@say &quot;hi&quot;"');
  });
});
