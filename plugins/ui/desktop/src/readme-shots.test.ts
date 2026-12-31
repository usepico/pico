import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { expect, it } from "vitest";
import { maxBytes, problemsIn, replacing, verdictOf } from "../test/shots/compare.ts";
import { decode, type Picture } from "../test/shots/png.ts";

const repo = `${import.meta.dirname}/../../../..`;
const card = new Uint8Array(readFileSync(`${repo}/plugins/ask/docs/card.png`));

const crc = (() => {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  return (bytes: Uint8Array) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = (table[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
})();

const chunk = (type: string, data: Uint8Array) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  out.set(data, 8);
  out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c;
  const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
};

// Row y uses PNG filter (y + first) % 5 when filtered, and filter 0 otherwise.
const encode = ({ width, height, pixels }: Picture, level = 9, filtered = false) => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const stride = width * 4;
  const rows = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const filter = filtered ? y % 5 : 0;
    rows[y * (stride + 1)] = filter;
    for (let x = 0; x < stride; x += 1) {
      const byte = pixels[y * stride + x] ?? 0;
      const left = x >= 4 ? (pixels[y * stride + x - 4] ?? 0) : 0;
      const up = y > 0 ? (pixels[(y - 1) * stride + x] ?? 0) : 0;
      const upLeft = y > 0 && x >= 4 ? (pixels[(y - 1) * stride + x - 4] ?? 0) : 0;
      const predicted = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter] ?? 0;
      rows[y * (stride + 1) + 1 + x] = (byte - predicted) & 0xff;
    }
  }
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(rows, { level })),
      chunk("IEND", new Uint8Array()),
    ]),
  );
};

const real = decode(card);

const edited = (change: (pixels: Uint8Array, at: (x: number, y: number) => number) => void) => {
  const pixels = real.pixels.slice();
  change(pixels, (x, y) => (y * real.width + x) * 4);
  return encode({ ...real, pixels });
};

// Where the 2x picture of the ask card draws its parts, read off docs/card.png: the label "Postgres" and
// the label "SQLite" below it, and the Send button.
const postgres = { x: 110, y: 225, width: 130, height: 30 };
const sqlite = { x: 110, y: 341, width: 130, height: 30 };
const send = { x: 964, y: 450, width: 122, height: 88 };

const copyBlock = (
  pixels: Uint8Array,
  at: (x: number, y: number) => number,
  from: { x: number; y: number },
  to: { x: number; y: number },
  size: { width: number; height: number },
) => {
  const source = pixels.slice();
  for (let y = 0; y < size.height; y += 1)
    for (let x = 0; x < size.width; x += 1)
      for (let c = 0; c < 4; c += 1)
        pixels[at(to.x + x, to.y + y) + c] = source[at(from.x + x, from.y + y) + c] ?? 0;
};

it("accepts the same pixels however the PNG is compressed", () => {
  const again = encode(real, 1);
  expect(again.length).not.toBe(card.length);
  expect(verdictOf(card, again)._tag).toBe("Same");
});

it("reads the pixels of a PNG whose rows use every filter", () => {
  expect(Buffer.from(decode(encode(real, 9, true)).pixels).equals(real.pixels)).toBe(true);
});

it("calls a picture stale when one pixel differs, by one level in one channel", () => {
  const one = edited((pixels, at) => {
    pixels[at(300, 300) + 1] = (pixels[at(300, 300) + 1] ?? 0) ^ 1;
  });
  expect(verdictOf(card, one)).toEqual({
    _tag: "Changed",
    pixels: 1,
    of: real.width * real.height,
    largest: 1,
  });
});

it("calls a picture stale when a label shows other text", () => {
  const changed = edited((pixels, at) => copyBlock(pixels, at, sqlite, postgres, postgres));
  const verdict = verdictOf(card, changed);
  expect(verdict._tag).toBe("Changed");
  expect(verdict._tag === "Changed" && verdict.pixels).toBeGreaterThan(300);
});

it("calls a picture stale when a button moved four points", () => {
  const moved = edited((pixels, at) =>
    copyBlock(pixels, at, send, { x: send.x - 8, y: send.y }, send),
  );
  expect(verdictOf(card, moved)._tag).toBe("Changed");
});

it("tells a picture of another size, a missing picture and a picture over the size limit apart", () => {
  const cropped = encode({
    width: real.width,
    height: real.height - 2,
    pixels: real.pixels.subarray(0, real.width * (real.height - 2) * 4),
  });
  expect(verdictOf(card, cropped)).toEqual({
    _tag: "Resized",
    was: `${real.width}x${real.height}`,
    now: `${real.width}x${real.height - 2}`,
  });
  expect(verdictOf(undefined, card)).toEqual({ _tag: "Missing" });
  const noise = real.pixels.slice();
  for (let at = 0; at < noise.length; at += 1)
    noise[at] = Math.imul(at ^ (at >>> 7), 2654435761) >>> 24;
  const large = encode({ ...real, pixels: noise });
  expect(large.length).toBeGreaterThan(maxBytes);
  expect(verdictOf(card, large)).toEqual({ _tag: "Large", bytes: large.length });
});

it("lists every picture that is not the committed one, and the way to replace them", () => {
  const rows = [
    { path: "plugins/ask/docs/card.png", verdict: verdictOf(card, card) },
    { path: "plugins/a/docs/one.png", verdict: verdictOf(undefined, card) },
    {
      path: "plugins/b/docs/two.png",
      verdict: verdictOf(
        card,
        edited((pixels, at) => copyBlock(pixels, at, sqlite, postgres, postgres)),
      ),
    },
  ];
  const text = problemsIn(rows);
  expect(text.split("\n")).toHaveLength(2);
  expect(text).toContain("- plugins/a/docs/one.png: not committed yet");
  expect(text).toMatch(/- plugins\/b\/docs\/two\.png: \d+ of \d+ pixels differ/u);
  expect(text).not.toContain("card.png");
  expect(replacing).toContain("gh run download");
});

it("fails an unknown plugin name with the plugins that have pictures, before opening the app", () => {
  const run = spawnSync("bun", ["plugins/ui/desktop/test/shots/cli.ts", "nope", "ask"], {
    cwd: repo,
    encoding: "utf8",
  });
  expect(run.status).toBe(2);
  expect(run.stderr).toContain("No pictures are defined for nope.");
  expect(run.stderr).toContain("Plugins with pictures: ask, composer-ui.");
});
