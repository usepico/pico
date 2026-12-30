// Derived from Paseo packages/relay@d13438b (Apache-2.0, Copyright (c) 2025-present Mohamed Boudra); modified for pico.
import { describe, expect, test } from "@effect/vitest";
import { deflateRaw } from "pako";
import { incompressible } from "../test/bytes.ts";
import { CipherState, NoiseProtocolError } from "./noise/index.ts";
import {
  COMPRESS_MIN_BYTES,
  decodeProtectedRecord,
  encodeProtectedRecord,
  MAX_CHUNK_DATA_BYTES,
  MAX_FRAME_BYTES,
  protectedRecordByteLength,
} from "./protected-records.ts";

const KEY = new Uint8Array(32).map((_, i) => i + 1);

function cipher(): CipherState {
  const state = new CipherState();
  state.initializeKey(KEY.slice());
  return state;
}

function pair(): { sender: CipherState; receiver: CipherState } {
  return { sender: cipher(), receiver: cipher() };
}

function jsonFrameOf(length: number): Uint8Array {
  const rows: Array<string> = [];
  for (let seq = 0, size = 0; size < length; seq += 1) {
    const row = JSON.stringify({
      seq,
      sessionId: "01M7PNR2HSQ1RNXJAX6599K645",
      text: `step ${seq}`,
    });
    rows.push(row);
    size += row.length + 1;
  }
  return new TextEncoder().encode(rows.join(",").slice(0, length));
}

function firstChunkFlags(record: Uint8Array): number {
  const length = new DataView(record.buffer, record.byteOffset).getUint16(0);
  return cipher().decryptWithAd(EMPTY, record.subarray(2, 2 + length))[1] ?? -1;
}

function forgeRecord(
  sender: CipherState,
  kind: number,
  flags: number,
  payload: Uint8Array,
): Uint8Array {
  const chunks = Math.max(1, Math.ceil(payload.byteLength / MAX_CHUNK_DATA_BYTES));
  return concat(
    ...Array.from({ length: chunks }, (_, index) =>
      reencrypt(
        sender,
        chunkPlaintext(
          kind,
          flags | (index === 0 ? 0x01 : 0) | (index === chunks - 1 ? 0x02 : 0),
          payload.byteLength,
          payload.subarray(index * MAX_CHUNK_DATA_BYTES, (index + 1) * MAX_CHUNK_DATA_BYTES),
        ),
      ),
    ),
  );
}

const EMPTY = new Uint8Array(0);

function reencrypt(sender: CipherState, plaintext: Uint8Array): Uint8Array {
  const ct = sender.encryptWithAd(EMPTY, plaintext);
  const out = new Uint8Array(2 + ct.byteLength);
  out[0] = ct.byteLength >>> 8;
  out[1] = ct.byteLength & 0xff;
  out.set(ct, 2);
  return out;
}

function chunkPlaintext(kind: number, flags: number, total: number, data: Uint8Array): Uint8Array {
  const pt = new Uint8Array(6 + data.byteLength);
  pt[0] = kind;
  pt[1] = flags;
  pt[2] = (total >>> 24) & 0xff;
  pt[3] = (total >>> 16) & 0xff;
  pt[4] = (total >>> 8) & 0xff;
  pt[5] = total & 0xff;
  pt.set(data, 6);
  return pt;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.byteLength;
  }
  return out;
}

describe("protected records", () => {
  test.each([
    ["empty text", "text", 0],
    ["empty binary", "binary", 0],
    ["small binary", "binary", 100],
    ["exactly one chunk", "text", MAX_CHUNK_DATA_BYTES],
    ["one byte over a chunk", "binary", MAX_CHUNK_DATA_BYTES + 1],
    ["exact multiple of chunks", "text", MAX_CHUNK_DATA_BYTES * 3],
    ["three and a bit chunks", "binary", MAX_CHUNK_DATA_BYTES * 3 + 17],
  ] as const)("round-trips %s", (_label, kind, length) => {
    const { sender, receiver } = pair();
    const frame = incompressible(length);
    const record = encodeProtectedRecord(kind, frame, sender);
    expect(record.byteLength).toBe(protectedRecordByteLength(length));
    const decoded = decodeProtectedRecord(record, receiver);
    expect(decoded.kind).toBe(kind);
    expect(Buffer.from(decoded.data).equals(Buffer.from(frame))).toBe(true);
    expect(receiver.nonce()).toBe(sender.nonce());
  });

  test("rejects two valid records concatenated into one message", () => {
    const { sender, receiver } = pair();
    const a = encodeProtectedRecord("text", incompressible(10), sender);
    const b = encodeProtectedRecord("text", incompressible(10), sender);
    expect(() => decodeProtectedRecord(concat(a, b), receiver)).toThrow(NoiseProtocolError);
  });

  test("rejects a multi-chunk record split across messages", () => {
    const { sender, receiver } = pair();
    const record = encodeProtectedRecord(
      "binary",
      incompressible(MAX_CHUNK_DATA_BYTES + 5),
      sender,
    );
    const firstChunkLength = 2 + new DataView(record.buffer).getUint16(0);
    const firstOnly = record.subarray(0, firstChunkLength);
    expect(() => decodeProtectedRecord(firstOnly, receiver)).toThrow(NoiseProtocolError);
  });

  test("rejects a record whose complete final chunk is removed", () => {
    const { sender, receiver } = pair();
    const record = encodeProtectedRecord(
      "binary",
      incompressible(MAX_CHUNK_DATA_BYTES * 2),
      sender,
    );
    const firstChunkLength = 2 + new DataView(record.buffer).getUint16(0);
    expect(() => decodeProtectedRecord(record.subarray(0, firstChunkLength), receiver)).toThrow(
      NoiseProtocolError,
    );
  });

  test("rejects zero chunks and trailing bytes", () => {
    const { sender, receiver } = pair();
    expect(() => decodeProtectedRecord(new Uint8Array(0), receiver)).toThrow(NoiseProtocolError);
    const record = encodeProtectedRecord("text", incompressible(3), sender);
    expect(() => decodeProtectedRecord(concat(record, new Uint8Array([0])), receiver)).toThrow(
      NoiseProtocolError,
    );
  });

  test("rejects an extra zero-byte FINAL chunk after an exact-multiple frame", () => {
    const { sender, receiver } = pair();
    const total = MAX_CHUNK_DATA_BYTES;
    const data = incompressible(total);
    const forged = concat(
      reencrypt(sender, chunkPlaintext(0x00, 0x01, total, data)),
      reencrypt(sender, chunkPlaintext(0x00, 0x02, total, EMPTY)),
    );
    expect(() => decodeProtectedRecord(forged, receiver)).toThrow(NoiseProtocolError);
  });

  test("rejects reserved flags, invalid kind, changed kind, and changed total length", () => {
    const cases: Array<[Uint8Array[]]> = [
      [[chunkPlaintext(0x00, 0x01 | 0x02 | 0x08, 1, new Uint8Array([1]))]],
      [[chunkPlaintext(0x02, 0x03, 1, new Uint8Array([1]))]],
      [
        [
          chunkPlaintext(
            0x00,
            0x01,
            MAX_CHUNK_DATA_BYTES + 1,
            incompressible(MAX_CHUNK_DATA_BYTES),
          ),
          chunkPlaintext(0x01, 0x02, MAX_CHUNK_DATA_BYTES + 1, new Uint8Array([1])),
        ],
      ],
      [
        [
          chunkPlaintext(
            0x00,
            0x01,
            MAX_CHUNK_DATA_BYTES + 1,
            incompressible(MAX_CHUNK_DATA_BYTES),
          ),
          chunkPlaintext(0x00, 0x02, MAX_CHUNK_DATA_BYTES + 2, new Uint8Array([1, 2])),
        ],
      ],
    ];
    for (const [plaintexts] of cases) {
      const { sender, receiver } = pair();
      const forged = concat(...plaintexts.map((pt) => reencrypt(sender, pt)));
      expect(() => decodeProtectedRecord(forged, receiver)).toThrow(NoiseProtocolError);
    }
  });

  test("rejects a tampered chunk without advancing past it, and later chunks never escape", () => {
    const { sender, receiver } = pair();
    const record = encodeProtectedRecord(
      "binary",
      incompressible(MAX_CHUNK_DATA_BYTES + 5),
      sender,
    );
    const tampered = record.slice();
    tampered.set([(tampered.at(12) ?? 0) ^ 0x01], 12);
    expect(() => decodeProtectedRecord(tampered, receiver)).toThrow(NoiseProtocolError);
    expect(receiver.nonce()).toBe(0n);
  });

  test("rejects a record whose header claims more bytes than it carries before allocating", () => {
    const { sender, receiver } = pair();
    const claimed = 64 * 1024 * 1024;
    const forged = reencrypt(sender, chunkPlaintext(0x01, 0x01, claimed, new Uint8Array([1])));
    const before = process.memoryUsage().arrayBuffers;
    expect(() => decodeProtectedRecord(forged, receiver)).toThrow("record length mismatch");
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(1024 * 1024);
    const { sender: s2, receiver: r2 } = pair();
    const genuine = encodeProtectedRecord(
      "binary",
      incompressible(MAX_CHUNK_DATA_BYTES * 2 + 1),
      s2,
    );
    const firstChunkOnly = genuine.subarray(0, 2 + 6 + MAX_CHUNK_DATA_BYTES + 16);
    expect(() => decodeProtectedRecord(firstChunkOnly, r2)).toThrow("record length mismatch");
    expect(r2.nonce()).toBe(1n);
  });

  test("refuses to send a frame over 64 MiB, or one whose record is over the relay's 32 MiB, and spends no nonce on it", () => {
    const { sender } = pair();
    const refused = [new Uint8Array(MAX_FRAME_BYTES + 1), incompressible(32 * 1024 * 1024)];
    for (const frame of refused)
      expect(() => encodeProtectedRecord("binary", frame, sender)).toThrow(NoiseProtocolError);
    expect(sender.nonce()).toBe(0n);
  }, 60_000);

  test("refuses a record over the reader's limit before decrypting it, and a smaller one that inflates past it", () => {
    const { sender, receiver } = pair();
    const atLimit = encodeProtectedRecord("text", incompressible(4096 - 24), sender);
    expect(decodeProtectedRecord(atLimit, receiver, 4096).data.byteLength).toBe(4096 - 24);
    const over = encodeProtectedRecord("text", incompressible(4096 - 23), sender);
    expect(() => decodeProtectedRecord(over, receiver, 4096)).toThrow(NoiseProtocolError);
    expect(receiver.nonce()).toBe(1n);
    decodeProtectedRecord(over, receiver);
    const inflating = encodeProtectedRecord("text", new Uint8Array(5000), sender);
    expect(inflating.byteLength).toBeLessThan(4096);
    expect(() => decodeProtectedRecord(inflating, receiver, 4096)).toThrow(NoiseProtocolError);
  });

  test("a record delivered twice fails the second time", () => {
    const { sender, receiver } = pair();
    const record = encodeProtectedRecord("text", incompressible(20), sender);
    decodeProtectedRecord(record, receiver);
    expect(() => decodeProtectedRecord(record, receiver)).toThrow(NoiseProtocolError);
  });
});

describe("protected record compression", () => {
  test.each(["text", "binary"] as const)(
    "a %s frame is compressed only from the threshold up and round-trips either way",
    (kind) => {
      const small = jsonFrameOf(COMPRESS_MIN_BYTES - 1);
      const large = jsonFrameOf(COMPRESS_MIN_BYTES);
      const smallRecord = encodeProtectedRecord(kind, small, cipher());
      const largeRecord = encodeProtectedRecord(kind, large, cipher());
      expect(firstChunkFlags(smallRecord)).toBe(0x03);
      expect(smallRecord.byteLength).toBe(protectedRecordByteLength(small.byteLength));
      expect(firstChunkFlags(largeRecord)).toBe(0x03 | 0x04);
      expect(largeRecord.byteLength).toBeLessThan(large.byteLength / 2);
      for (const [record, frame] of [
        [smallRecord, small],
        [largeRecord, large],
      ] as const) {
        const decoded = decodeProtectedRecord(record, cipher());
        expect(decoded.kind).toBe(kind);
        expect(Buffer.from(decoded.data).equals(Buffer.from(frame))).toBe(true);
      }
    },
  );

  test.each([
    ["text", 3 * 1024 * 1024],
    ["binary", 3 * 1024 * 1024],
  ] as const)("a %s frame of %i bytes travels compressed and round-trips", (kind, length) => {
    const { sender, receiver } = pair();
    const frame = jsonFrameOf(length);
    const record = encodeProtectedRecord(kind, frame, sender);
    expect(firstChunkFlags(record) & 0x04).toBe(0x04);
    expect(record.byteLength).toBeLessThan(frame.byteLength / 2);
    const decoded = decodeProtectedRecord(record, receiver);
    expect(decoded.kind).toBe(kind);
    expect(Buffer.from(decoded.data).equals(Buffer.from(frame))).toBe(true);
    expect(receiver.nonce()).toBe(sender.nonce());
  });

  test("a large frame travels uncompressed when deflate cannot shrink it", () => {
    const random = incompressible(MAX_CHUNK_DATA_BYTES * 2);
    const json = jsonFrameOf(MAX_CHUNK_DATA_BYTES * 2);
    const randomRecord = encodeProtectedRecord("binary", random, cipher());
    const jsonRecord = encodeProtectedRecord("binary", json, cipher());
    expect(firstChunkFlags(randomRecord)).toBe(0x01);
    expect(randomRecord.byteLength).toBe(protectedRecordByteLength(random.byteLength));
    expect(firstChunkFlags(jsonRecord)).toBe(0x03 | 0x04);
    expect(
      Buffer.from(decodeProtectedRecord(randomRecord, cipher()).data).equals(Buffer.from(random)),
    ).toBe(true);
  });

  test("rejects a compressed frame that inflates past the cap", () => {
    const { sender, receiver } = pair();
    const bomb = deflateRaw(new Uint8Array(MAX_FRAME_BYTES + 1));
    expect(bomb.byteLength).toBeLessThan(MAX_FRAME_BYTES / 500);
    expect(() => decodeProtectedRecord(forgeRecord(sender, 0x01, 0x04, bomb), receiver)).toThrow(
      new NoiseProtocolError("inflated frame too large"),
    );
  }, 30_000);

  test("rejects corrupted and truncated compressed payloads as protocol errors", () => {
    const valid = deflateRaw(jsonFrameOf(200_000));
    for (const payload of [
      incompressible(5000),
      valid.subarray(0, valid.byteLength >>> 1),
      new Uint8Array([0xff, 0xff, 0xff]),
    ]) {
      const { sender, receiver } = pair();
      expect(() =>
        decodeProtectedRecord(forgeRecord(sender, 0x00, 0x04, payload), receiver),
      ).toThrow(new NoiseProtocolError("invalid compressed frame"));
    }
  });

  test.each([
    ["an empty payload", () => EMPTY],
    ["a stored block whose length complement is wrong", () => new Uint8Array([1, 1, 0, 0, 0, 65])],
    [
      "one byte after the end of the stream",
      () => concat(deflateRaw(jsonFrameOf(5000)), new Uint8Array([0])),
    ],
    [
      "megabytes after the end of the stream",
      () => concat(deflateRaw(jsonFrameOf(5000)), new Uint8Array(4 * 1024 * 1024)),
    ],
    [
      "megabytes after an empty stream",
      () => concat(new Uint8Array([3, 0]), new Uint8Array(4 * 1024 * 1024)),
    ],
  ])("rejects a compressed payload that is %s", (_label, payload) => {
    const { sender, receiver } = pair();
    expect(() =>
      decodeProtectedRecord(forgeRecord(sender, 0x00, 0x04, payload()), receiver),
    ).toThrow(new NoiseProtocolError("invalid compressed frame"));
  });

  test("rejects a record whose compressed flag changes between chunks", () => {
    const { sender, receiver } = pair();
    const total = MAX_CHUNK_DATA_BYTES + 1;
    const forged = concat(
      reencrypt(
        sender,
        chunkPlaintext(0x01, 0x01 | 0x04, total, incompressible(MAX_CHUNK_DATA_BYTES)),
      ),
      reencrypt(sender, chunkPlaintext(0x01, 0x02, total, new Uint8Array([1]))),
    );
    expect(() => decodeProtectedRecord(forged, receiver)).toThrow(
      "compression changed inside record",
    );
  });
});
