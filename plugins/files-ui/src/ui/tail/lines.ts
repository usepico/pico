// A part of a file as blocks of whole lines, so that a line that arrives changes the last block only.

export const blockLines = 256;
const blockBytes = 64 * 1024;

export interface Block {
  // Where the block starts in the file, which is also its identity while it lives.
  readonly offset: number;
  // The file position after the last byte the text shows. It is short of the bytes given when they end in
  // the middle of a character.
  readonly end: number;
  readonly text: string;
  readonly lines: number;
}

const decoder = new TextDecoder();

const unfinished = (bytes: Uint8Array) => {
  let back = 0;
  while (back < 3 && back < bytes.length && ((bytes[bytes.length - back - 1] ?? 0) & 0xc0) === 0x80)
    back++;
  if (back === bytes.length) return 0;
  const lead = bytes[bytes.length - back - 1] ?? 0;
  const need = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
  return need > back + 1 ? back + 1 : 0;
};

const breaksIn = (text: string) => {
  let breaks = 0;
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) breaks++;
  return breaks;
};

export const countBreaks = (bytes: Uint8Array) => {
  let breaks = 0;
  for (let at = bytes.indexOf(10); at !== -1; at = bytes.indexOf(10, at + 1)) breaks++;
  return breaks;
};

// Blocks of the bytes from `from` on, which begin at `offset` in the file. Every block but the last ends
// with a line break.
export const blocksOf = (bytes: Uint8Array, offset: number, from = 0): ReadonlyArray<Block> => {
  const blocks: Array<Block> = [];
  for (let at = from; at < bytes.length; ) {
    let stop = at;
    let lines = 0;
    while (stop < bytes.length && lines < blockLines && stop - at < blockBytes) {
      const next = bytes.indexOf(10, stop);
      stop = next === -1 ? bytes.length : next + 1;
      lines++;
    }
    const whole = bytes[stop - 1] === 10;
    const slice = bytes.subarray(at, whole ? stop : stop - unfinished(bytes.subarray(at, stop)));
    if (slice.length > 0) {
      const text = decoder.decode(slice);
      blocks.push({
        offset: offset + at,
        end: offset + at + slice.length,
        text,
        lines: breaksIn(text) + (whole ? 0 : 1),
      });
    }
    at = stop;
  }
  return blocks;
};

// The blocks after the bytes grew: the last block is cut again from its start, and is kept as it is when
// nothing of it changed.
export const extended = (
  blocks: ReadonlyArray<Block>,
  bytes: Uint8Array,
  offset: number,
): ReadonlyArray<Block> => {
  const last = blocks.at(-1);
  if (last === undefined) return blocksOf(bytes, offset);
  const fresh = blocksOf(bytes, offset, last.offset - offset);
  const same = fresh[0]?.end === last.end && fresh[0]?.text === last.text;
  return [...blocks.slice(0, -1), ...(same ? [last, ...fresh.slice(1)] : fresh)];
};

// Where a part that was read from `offset` in the file starts in `bytes`: at a line start when one is in the
// first half, else at a character start, so that no line and no character is cut at its top.
export const startIn = (bytes: Uint8Array, offset: number) => {
  if (offset === 0) return 0;
  const next = bytes.indexOf(10);
  if (next !== -1 && next < bytes.length / 2) return next + 1;
  let at = 0;
  while (at < 3 && at < bytes.length && ((bytes[at] ?? 0) & 0xc0) === 0x80) at++;
  return at;
};

// The blocks left when whole ones are dropped from the front while at least `keep` bytes remain.
export const trimmed = (blocks: ReadonlyArray<Block>, keep: number) => {
  const end = blocks.at(-1)?.end ?? 0;
  let dropped = 0;
  let lines = 0;
  while (blocks.length - dropped > 1 && end - (blocks[dropped + 1]?.offset ?? end) >= keep) {
    lines += blocks[dropped]?.lines ?? 0;
    dropped++;
  }
  return { blocks: blocks.slice(dropped), lines };
};
