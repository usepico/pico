import * as Effect from "effect/Effect";
import { deflateSync } from "node:zlib";
import { saying } from "../pico.ts";
import { inSession, type PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T7J1";

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

const crc = (bytes: Uint8Array) => {
  let c = 0xffffffff;
  for (const byte of bytes) c = (crcTable[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const chunk = (type: string, data: Uint8Array) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  out.set(data, 8);
  out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};

// Sky over water: three flat bands, so that the picture is the same on every machine.
const bands = [
  [246, 190, 120],
  [226, 120, 110],
  [70, 100, 160],
] as const;

const harbor = (width: number, height: number) => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const [r, g, b] = bands[Math.floor((y * bands.length) / height)] ?? bands[0];
    for (let x = 0; x < width; x += 1) rows.set([r, g, b], y * (width * 3 + 1) + 1 + x * 3);
  }
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(rows, { level: 9 })),
      chunk("IEND", new Uint8Array()),
    ]),
  );
};

const picture = 'img[alt="Harbor at dusk"]';

export const imagesUi: PluginShots = {
  plugin: "images-ui",
  prepare: (scene) =>
    Effect.gen(function* () {
      yield* scene.bytes("harbor.png", harbor(360, 180));
      yield* scene.chat(session, saying("Here is the harbor:\n\n![Harbor at dusk](harbor.png)"));
    }),
  shots: [
    {
      name: "reply",
      session,
      wait: inSession(session, picture),
      shoot: [inSession(session, '[data-testid="markdown-ui/markdown"]')],
    },
  ],
};
