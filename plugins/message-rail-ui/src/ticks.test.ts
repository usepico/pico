import { describe, expect, it } from "@effect/vitest";
import { Seq } from "@usepico/transcript/api";
import { writeMention } from "@usepico/mentions/api";
import { reply, user } from "../test/rail.ts";
import { currentOf, textOf, ticksOf } from "./ticks.ts";

const image = { session: "s", hash: "a".repeat(64), mime: "image/png", width: 4, height: 4 };

describe("the text of a tick", () => {
  it("is the message as typed, with each mention as @ and its label", () => {
    const mention = writeMention({ label: "harbor", type: "acme/notes-ui/note", id: "1" });
    expect(textOf({ text: `see ${mention}, then **bold** and *.ts` })).toBe(
      "see @harbor, then **bold** and *.ts",
    );
  });

  it("is how many images a message has when it has no text", () => {
    expect(textOf({ text: "", images: [image as never] })).toBe("1 image");
    expect(textOf({ text: " \n", images: [image as never, image as never] })).toBe("2 images");
    expect(textOf({ text: "look", images: [image as never] })).toBe("look");
  });
});

describe("the ticks of the rows", () => {
  it("are one for each user row, however many rows there are, and none for another row or one that is not a message", () => {
    const rows = Array.from({ length: 1_500 }, (_, index) =>
      index % 40 === 0 ? user(index + 1, `m${index}`) : reply(index + 1),
    );
    const odd = { ...user(3_000, "x"), data: { nothing: true } as never };
    const ticks = ticksOf([...rows, odd]);
    expect(ticks).toHaveLength(38);
    expect(ticks[0]).toStrictEqual({ seq: 1, text: "m0" });
    expect(ticks.at(-1)).toStrictEqual({ seq: 1_481, text: "m1480" });
  });

  it("are made once for the rows the rail is drawn again with", () => {
    const rows = [user(1, "a"), reply(2), user(3, "b")];
    expect(ticksOf(rows)).toBe(ticksOf(rows));
    expect(ticksOf([...rows])).not.toBe(ticksOf(rows));
  });

  it("leave out a user row that a handler dropped", () => {
    const all = [user(1, "a"), reply(2), user(3, "b")];
    expect(ticksOf(all.filter((row) => row.seqs[0] !== 1)).map(({ seq }) => seq)).toStrictEqual([
      3,
    ]);
  });
});

describe("the current tick", () => {
  const rows = [reply(1), user(2, "a"), reply(3), user(4, "b"), reply(5)];
  const ticks = ticksOf(rows);

  it("is the last user row at or before the row at the reading position, else the first", () => {
    expect(currentOf(rows, ticks, Seq.make(5))).toBe(1);
    expect(currentOf(rows, ticks, Seq.make(4))).toBe(1);
    expect(currentOf(rows, ticks, Seq.make(3))).toBe(0);
    expect(currentOf(rows, ticks, Seq.make(1))).toBe(0);
    expect(currentOf(rows, ticks, null)).toBe(0);
    expect(currentOf(rows, ticks, Seq.make(99))).toBe(0);
  });
});
