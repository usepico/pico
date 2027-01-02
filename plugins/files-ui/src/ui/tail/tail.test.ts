import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { property, withRerunHint } from "@usepico/kernel/testing";
import { ContentHash, textLimit } from "@usepico/files-ui/api";
import {
  type Arrival,
  arrive,
  blockLines,
  blocksOf,
  counted,
  extended,
  firstNumber,
  type Part,
  partLimit,
  startIn,
  trimmed,
  windowOf,
} from "@usepico/files-ui/testing";

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const hash = ContentHash.make("0".repeat(64));
const join = (part: Part) => part.blocks.map((block) => block.text).join("");
const breaksBefore = (file: Uint8Array, at: number) =>
  file.slice(0, at).filter((b) => b === 10).length;

const fileOf = (lines: ReadonlyArray<string>) => encode(lines.map((line) => `${line}\n`).join(""));

describe("blocks of whole lines", () => {
  it("cut a text at line breaks, every block but the last ending with one", () => {
    const text = Array.from({ length: blockLines * 2 + 5 }, (_, at) => `line ${at}\n`).join("");
    const blocks = blocksOf(encode(text), 1000);
    expect(blocks.map(({ lines }) => lines)).toStrictEqual([blockLines, blockLines, 5]);
    expect(blocks.map(({ text }) => text).join("")).toBe(text);
    expect(blocks[1]?.offset).toBe(1000 + encode(blocks[0]?.text ?? "").length);
    expect(blocks.slice(0, -1).every(({ text }) => text.endsWith("\n"))).toBe(true);
  });

  it("count a last line with no break as a line, and leave a cut character out until it is whole", () => {
    const whole = encode("a\n你好");
    const cut = whole.subarray(0, whole.length - 2);
    const [block] = blocksOf(cut, 0);
    expect(block?.text).toBe("a\n你");
    expect(block?.lines).toBe(2);
    expect(block?.end).toBe(cut.length - 1);
    expect(blocksOf(whole, 0)[0]?.text).toBe("a\n你好");
  });

  it("keep the blocks that did not change when bytes are added", () => {
    const first = blocksOf(fileOf(Array.from({ length: 600 }, (_, at) => `l${at}`)), 0);
    const bytes = fileOf(Array.from({ length: 601 }, (_, at) => `l${at}`));
    const next = extended(first, bytes, 0);
    expect(next.length).toBe(first.length);
    expect(next[0]).toBe(first[0]);
    expect(next[1]).toBe(first[1]);
    expect(next.at(-1)?.text.endsWith("l600\n")).toBe(true);
  });

  it("start after the first line break when one is in the first half, else at a character", () => {
    expect(startIn(encode("tail\nnext line\nmore lines\n"), 500)).toBe(5);
    expect(startIn(encode("x".repeat(40) + "\nshort"), 500)).toBe(0);
    const han = encode("你好世界");
    expect(startIn(han.subarray(1), 500)).toBe(2);
    expect(startIn(encode("anything\n"), 0)).toBe(0);
  });
});

const text = Schema.String.check(Schema.isMaxLength(400));
const chunks = Schema.Array(text).check(Schema.isMaxLength(12));

describe("a part of a file", () => {
  it.prop(
    "shows the file from its start with the numbers of the whole file, as it grows and is followed",
    [
      Schema.Array(Schema.String.check(Schema.isMaxLength(60))).check(Schema.isMaxLength(900)),
      chunks,
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5000 })),
    ],
    withRerunHint(([lines, more, cutAt]) => {
      let file = fileOf(lines);
      const offset = Math.min(cutAt, file.length);
      let part: Part | null = arrive(
        null,
        { path: "/a", offset, data: file.subarray(offset), hash, joined: false },
        true,
      );
      expect(decode(file.subarray(part.start))).toBe(join(part));
      part = counted(part, { offset, hash, from: 0, breaks: breaksBefore(file, offset) });
      for (const piece of more) {
        file = Uint8Array.from([...file, ...encode(piece)]);
        part = arrive(
          part,
          { path: "/a", offset: part.start, data: file.subarray(part.start), hash, joined: true },
          true,
        );
        const shown = file.subarray(part.start);
        expect(decode(shown.subarray(0, (part.blocks.at(-1)?.end ?? 0) - part.start))).toBe(
          join(part),
        );
        expect(firstNumber(part)).toBe(breaksBefore(file, part.start) + 1);
      }
      return true;
    }),
    property({ runs: 60, dailyRuns: 600, size: 30 }),
  );

  it("moves its start forward by whole blocks once it holds over 2 MiB, and keeps the numbers", () => {
    const line = `${"x".repeat(118)}\n`;
    const rows = Math.ceil((partLimit + 200_000) / line.length);
    const file = encode(line.repeat(rows));
    let part = arrive(
      null,
      { path: "/a", offset: 0, data: file.subarray(0, textLimit), hash, joined: false },
      true,
    );
    part = counted(part, { offset: 0, hash, from: 0, breaks: 0 });
    part = arrive(part, { path: "/a", offset: 0, data: file, hash, joined: true }, true);
    expect(part.start).toBeGreaterThan(0);
    expect(part.end - part.start).toBeGreaterThanOrEqual(textLimit);
    expect(part.end - part.start).toBeLessThan(textLimit + 64 * 1024 * 2);
    expect(firstNumber(part)).toBe(breaksBefore(file, part.start) + 1);
    expect(part.blocks[0]?.offset).toBe(part.start);
    expect(decode(file.subarray(part.start))).toBe(join(part));
  });

  it("does not move its start while it is not followed", () => {
    const line = `${"x".repeat(118)}\n`;
    const file = encode(line.repeat(Math.ceil((partLimit + 200_000) / line.length)));
    let part = arrive(
      null,
      { path: "/a", offset: 0, data: file.subarray(0, textLimit), hash, joined: false },
      false,
    );
    part = arrive(part, { path: "/a", offset: 0, data: file, hash, joined: true }, false);
    expect(part.start).toBe(0);
    expect(part.end).toBe(file.length);
  });

  it("starts again, with the count of the earlier anchor to go on from, when what arrived was not joined", () => {
    const first = fileOf(Array.from({ length: 10 }, (_, at) => `a${at}`));
    let part = arrive(null, { path: "/a", offset: 0, data: first, hash, joined: false }, true);
    part = counted(part, { offset: 0, hash, from: 0, breaks: 0 });
    const other = ContentHash.make("1".repeat(64));
    const second: Arrival = {
      path: "/a",
      offset: 20,
      data: fileOf(["b", "c", "d"]),
      hash: other,
      joined: false,
    };
    const next = arrive(part, second, true);
    expect(next.anchor.breaks).toBeNull();
    expect(next.anchor.since).toStrictEqual({ offset: 0, hash, length: first.length, breaks: 0 });
    expect(firstNumber(next)).toBeNull();
    const done = counted(next, { offset: 20, hash: other, from: 0, breaks: 7 });
    expect(firstNumber(done)).toBe(8 + 1 - 1 + breaksBefore(second.data, next.start - 20));
    const goneOn = counted(next, { offset: 20, hash: other, from: 0, breaks: 7 });
    expect(goneOn.anchor.breaks).toBe(7);
    expect(counted(next, { offset: 20, hash: hash, from: 0, breaks: 7 })).toBe(next);
  });
});

describe("what to ask pico for", () => {
  const big = 1400 * 1024 * 1024;
  const part = arrive(
    null,
    {
      path: "/a",
      offset: big - textLimit,
      data: fileOf(["x"]).subarray(0, 0),
      hash,
      joined: false,
    },
    true,
  );
  const held: Part = { ...part, start: big - textLimit + 100, end: big - 100 };

  it("asks for the newest end when there is no part, and for the place a reader left when it is not followed", () => {
    expect(windowOf(null, big, true, null)).toStrictEqual({
      offset: big - textLimit,
      length: partLimit,
    });
    expect(windowOf(null, big, false, 5000)).toStrictEqual({ offset: 5000, length: partLimit });
    expect(windowOf(null, big, true, 5000)).toStrictEqual({
      offset: big - textLimit,
      length: partLimit,
    });
  });

  it("asks from the start of the part: 3 MiB when followed, 2 MiB when not, so a full part is answered as unchanged", () => {
    expect(windowOf(held, big, true, null)).toStrictEqual({
      offset: held.start,
      length: 3 * textLimit,
    });
    expect(windowOf(held, big, false, null)).toStrictEqual({
      offset: held.start,
      length: partLimit,
    });
  });

  it("asks for the newest end when the file is shorter than the part, or a reader at the end is over a part behind", () => {
    expect(windowOf(held, 1000, false, null)).toStrictEqual({ offset: 0, length: partLimit });
    expect(windowOf(held, big + 2 * textLimit, true, null).offset).toBe(big + textLimit);
    expect(windowOf(held, big + 2 * textLimit, false, null).offset).toBe(held.start);
  });
});

describe("dropping blocks from the front", () => {
  it("leaves at least the bytes to keep, and the lines dropped are the lines of the blocks", () => {
    const blocks = blocksOf(encode("x\n".repeat(blockLines * 10)), 0);
    const cut = trimmed(blocks, 2 * blockLines * 2 + 1);
    expect(cut.lines).toBe(blockLines * (10 - cut.blocks.length));
    expect((cut.blocks.at(-1)?.end ?? 0) - (cut.blocks[0]?.offset ?? 0)).toBeGreaterThanOrEqual(
      2 * blockLines * 2,
    );
  });
});
