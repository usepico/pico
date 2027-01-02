import * as Schema from "effect/Schema";
import { ContentHash, textLimit } from "../../schemas.ts";
import { type Block, blocksOf, countBreaks, extended, startIn, trimmed } from "./lines.ts";

// What a part holds at most while its reader is at the end, before its start moves forward, and while the
// reader is scrolled up, when it stops taking lines.
export const partLimit = 2 * textLimit;
const followLength = 3 * textLimit;

const Breaks = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const BlockSchema = Schema.Struct({
  offset: Schema.Int,
  end: Schema.Int,
  text: Schema.String,
  lines: Schema.Int,
});

// The bytes a line count was asked for: the part as it first was, which the count names to pico by its
// hash, and the count of the line breaks before it when that is known.
export const Anchor = Schema.Struct({
  offset: Schema.Int,
  hash: ContentHash,
  length: Schema.Int,
  breaks: Schema.NullOr(Breaks),
  // An earlier anchor whose count is known, which pico counts on from.
  since: Schema.NullOr(
    Schema.Struct({ offset: Schema.Int, hash: ContentHash, length: Schema.Int, breaks: Breaks }),
  ),
});
export type Anchor = typeof Anchor.Type;

export const Part = Schema.Struct({
  path: Schema.String,
  // The file position of its first byte, and the one after its last.
  start: Schema.Int,
  end: Schema.Int,
  blocks: Schema.Array(BlockSchema),
  anchor: Anchor,
  // The line breaks between the anchor and the start, counted in bytes this page held.
  passed: Schema.Int,
});
export type Part = typeof Part.Type;

export interface Arrival {
  readonly path: string;
  readonly offset: number;
  readonly data: Uint8Array;
  readonly hash: ContentHash;
  // Whether data continues the bytes the page was given before.
  readonly joined: boolean;
}

const withStart = (part: Part, blocks: ReadonlyArray<Block>, passed: number): Part => ({
  ...part,
  blocks,
  start: blocks[0]?.offset ?? part.start,
  passed,
});

// The part after bytes arrived. A part that is followed moves its start forward, by whole blocks, once it
// holds more than partLimit.
export const arrive = (part: Part | null, got: Arrival, following: boolean): Part => {
  const end = got.offset + got.data.length;
  if (part !== null && got.joined && part.path === got.path) {
    const blocks = extended(part.blocks, got.data, got.offset);
    const grown = { ...part, end, blocks };
    if (!following || end - grown.start <= partLimit) return grown;
    const cut = trimmed(blocks, textLimit);
    return withStart(grown, cut.blocks, part.passed + cut.lines);
  }
  const from = startIn(got.data, got.offset);
  const since =
    part === null || part.path !== got.path
      ? null
      : part.anchor.breaks === null
        ? part.anchor.since
        : {
            offset: part.anchor.offset,
            hash: part.anchor.hash,
            length: part.anchor.length,
            breaks: part.anchor.breaks,
          };
  return {
    path: got.path,
    start: got.offset + from,
    end,
    blocks: blocksOf(got.data, got.offset, from),
    anchor: {
      offset: got.offset,
      hash: got.hash,
      length: got.data.length,
      breaks: null,
      since,
    },
    passed: countBreaks(got.data.subarray(0, from)),
  };
};

// What pico counted for the anchor: the line breaks before it, or before the offset the count went on from.
export const counted = (
  part: Part,
  answer: {
    readonly offset: number;
    readonly hash: string;
    readonly from: number;
    readonly breaks: number;
  },
): Part => {
  const { anchor } = part;
  if (anchor.offset !== answer.offset || anchor.hash !== answer.hash) return part;
  const base =
    answer.from === 0 ? 0 : anchor.since?.offset === answer.from ? anchor.since.breaks : undefined;
  return base === undefined
    ? part
    : { ...part, anchor: { ...anchor, breaks: base + answer.breaks } };
};

// The number of the part's first line, or null while it is not known.
export const firstNumber = (part: Part) =>
  part.anchor.breaks === null ? null : part.anchor.breaks + part.passed + 1;

export interface Window {
  readonly offset: number;
  readonly length: number;
}

// What to ask pico for, given the file's size as it was last described. The newest end is a part long before
// the end of the file; it is asked for when there is no part, when the file is shorter than the part, and
// when the reader is at the end and the part is more than one part behind the file.
export const windowOf = (
  part: Part | null,
  size: number,
  following: boolean,
  from: number | null,
): Window => {
  const newest = { offset: Math.max(0, size - textLimit), length: partLimit };
  if (part === null)
    return from === null || following ? newest : { offset: from, length: partLimit };
  if (size < part.end) return newest;
  if (following && size - part.end > textLimit) return newest;
  return { offset: part.start, length: following ? followLength : partLimit };
};
