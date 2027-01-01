// Derived from Paseo packages/relay@d13438b (Apache-2.0, Copyright (c) 2025-present Mohamed Boudra); modified for pico.
import { deflateRaw, Inflate } from "pako";
import {
  CipherState,
  NoiseProtocolError,
  NOISE_MAX_MESSAGE_BYTES,
  NOISE_TAG_BYTES,
} from "./noise/index.ts";

export type FrameKind = "text" | "binary";

const KIND_TEXT = 0x00;
const KIND_BINARY = 0x01;
const FLAG_FIRST = 0x01;
const FLAG_FINAL = 0x02;
const FLAG_COMPRESSED = 0x04;
const HEADER_BYTES = 6;
const LENGTH_PREFIX_BYTES = 2;
const EMPTY_AD = new Uint8Array(0);

export const MAX_CHUNK_DATA_BYTES = NOISE_MAX_MESSAGE_BYTES - NOISE_TAG_BYTES - HEADER_BYTES;
// Cloudflare closes a websocket that sends a Durable Object a larger message. A record holds one
// message, up to 64 MiB, and the websocket carries records up to this many bytes. A write over
// either fails and leaves the channel open.
export const maxRecordBytes = 32 * 1024 * 1024;
export const MAX_FRAME_BYTES = 64 * 1024 * 1024;
export const COMPRESS_MIN_BYTES = 2048;
const CHUNK_OVERHEAD_BYTES = LENGTH_PREFIX_BYTES + HEADER_BYTES + NOISE_TAG_BYTES;

export function chunkCount(frameBytes: number): number {
  return Math.max(1, Math.ceil(frameBytes / MAX_CHUNK_DATA_BYTES));
}

export function protectedRecordByteLength(frameBytes: number): number {
  return frameBytes + chunkCount(frameBytes) * CHUNK_OVERHEAD_BYTES;
}

export function encodeProtectedRecord(
  kind: FrameKind,
  frame: Uint8Array,
  sender: CipherState,
): Uint8Array<ArrayBuffer> {
  if (frame.byteLength > MAX_FRAME_BYTES) throw new NoiseProtocolError("frame too large");
  const { payload, compressed } = pack(frame);
  if (protectedRecordByteLength(payload.byteLength) > maxRecordBytes) {
    throw new NoiseProtocolError("record too large");
  }
  const chunks = chunkCount(payload.byteLength);
  const out = new Uint8Array(protectedRecordByteLength(payload.byteLength));
  let offset = 0;
  for (let index = 0; index < chunks; index += 1) {
    const start = index * MAX_CHUNK_DATA_BYTES;
    const data = payload.subarray(
      start,
      Math.min(payload.byteLength, start + MAX_CHUNK_DATA_BYTES),
    );
    const plaintext = new Uint8Array(HEADER_BYTES + data.byteLength);
    plaintext[0] = kind === "text" ? KIND_TEXT : KIND_BINARY;
    plaintext[1] =
      (index === 0 ? FLAG_FIRST : 0) |
      (index === chunks - 1 ? FLAG_FINAL : 0) |
      (compressed ? FLAG_COMPRESSED : 0);
    writeU32(plaintext, 2, payload.byteLength);
    plaintext.set(data, HEADER_BYTES);
    const ciphertext = sender.encryptWithAd(EMPTY_AD, plaintext);
    writeU16(out, offset, ciphertext.byteLength);
    out.set(ciphertext, offset + LENGTH_PREFIX_BYTES);
    offset += LENGTH_PREFIX_BYTES + ciphertext.byteLength;
  }
  return out;
}

export interface DecodedFrame {
  kind: FrameKind;
  data: Uint8Array;
}

export function decodeProtectedRecord(
  record: Uint8Array,
  receiver: CipherState,
  maxBytes = MAX_FRAME_BYTES,
): DecodedFrame {
  if (record.byteLength > maxBytes) throw new NoiseProtocolError("record too large");
  let offset = 0;
  let assembly: RecordAssembly | null = null;
  while (offset < record.byteLength) {
    if (assembly !== null && assembly.index >= assembly.expectedChunks) {
      throw new NoiseProtocolError("unexpected chunk after final");
    }
    const { chunk, next } = readChunk(record, offset, receiver);
    offset = next;
    assembly =
      assembly === null
        ? startAssembly(chunk, record.byteLength)
        : continueAssembly(assembly, chunk);
  }
  if (assembly === null) throw new NoiseProtocolError("empty record");
  if (assembly.index !== assembly.expectedChunks || assembly.written !== assembly.totalLength) {
    throw new NoiseProtocolError("record incomplete");
  }
  return {
    kind: assembly.kind,
    data: assembly.compressed ? inflate(assembly.frame, maxBytes) : assembly.frame,
  };
}

function pack(frame: Uint8Array): { payload: Uint8Array; compressed: boolean } {
  if (frame.byteLength < COMPRESS_MIN_BYTES) return { payload: frame, compressed: false };
  const deflated = deflateRaw(frame);
  return deflated.byteLength < frame.byteLength
    ? { payload: deflated, compressed: true }
    : { payload: frame, compressed: false };
}

function inflate(payload: Uint8Array, maxBytes: number): Uint8Array {
  const parts: Array<Uint8Array> = [];
  let size = 0;
  const inflater = new Inflate({ raw: true });
  inflater.onData = (part) => {
    size += part.byteLength;
    if (size > maxBytes) throw new NoiseProtocolError("inflated frame too large");
    parts.push(part);
  };
  inflater.push(payload.subarray(0, -1), false);
  if (inflater.ended) throw new NoiseProtocolError("invalid compressed frame");
  inflater.push(payload.subarray(-1), true);
  if (inflater.err !== 0) throw new NoiseProtocolError("invalid compressed frame");
  const frame = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    frame.set(part, offset);
    offset += part.byteLength;
  }
  return frame;
}

interface Chunk {
  kind: FrameKind;
  isFirst: boolean;
  isFinal: boolean;
  compressed: boolean;
  totalLength: number;
  data: Uint8Array;
}

interface RecordAssembly {
  kind: FrameKind;
  compressed: boolean;
  totalLength: number;
  expectedChunks: number;
  frame: Uint8Array;
  written: number;
  index: number;
}

function readChunk(
  record: Uint8Array,
  offset: number,
  receiver: CipherState,
): { chunk: Chunk; next: number } {
  if (record.byteLength - offset < LENGTH_PREFIX_BYTES) {
    throw new NoiseProtocolError("record truncated");
  }
  const ciphertextLength = readU16(record, offset);
  const start = offset + LENGTH_PREFIX_BYTES;
  if (
    ciphertextLength < NOISE_TAG_BYTES + HEADER_BYTES ||
    ciphertextLength > NOISE_MAX_MESSAGE_BYTES
  ) {
    throw new NoiseProtocolError("invalid chunk length");
  }
  if (record.byteLength - start < ciphertextLength) {
    throw new NoiseProtocolError("record truncated");
  }
  const plaintext = receiver.decryptWithAd(
    EMPTY_AD,
    record.subarray(start, start + ciphertextLength),
  );
  const header = view(plaintext);
  const flags = header.getUint8(1);
  if ((flags & ~(FLAG_FIRST | FLAG_FINAL | FLAG_COMPRESSED)) !== 0) {
    throw new NoiseProtocolError("reserved flag set");
  }
  return {
    chunk: {
      kind: decodeKind(header.getUint8(0)),
      isFirst: (flags & FLAG_FIRST) !== 0,
      isFinal: (flags & FLAG_FINAL) !== 0,
      compressed: (flags & FLAG_COMPRESSED) !== 0,
      totalLength: readU32(plaintext, 2),
      data: plaintext.subarray(HEADER_BYTES),
    },
    next: start + ciphertextLength,
  };
}

function startAssembly(chunk: Chunk, recordByteLength: number): RecordAssembly {
  if (!chunk.isFirst) throw new NoiseProtocolError("record does not start with FIRST");
  if (protectedRecordByteLength(chunk.totalLength) !== recordByteLength) {
    throw new NoiseProtocolError("record length mismatch");
  }
  const assembly: RecordAssembly = {
    kind: chunk.kind,
    compressed: chunk.compressed,
    totalLength: chunk.totalLength,
    expectedChunks: chunkCount(chunk.totalLength),
    frame: new Uint8Array(chunk.totalLength),
    written: 0,
    index: 0,
  };
  return appendChunk(assembly, chunk);
}

function continueAssembly(assembly: RecordAssembly, chunk: Chunk): RecordAssembly {
  if (chunk.isFirst) throw new NoiseProtocolError("FIRST repeated inside record");
  if (chunk.kind !== assembly.kind) {
    throw new NoiseProtocolError("frame kind changed inside record");
  }
  if (chunk.compressed !== assembly.compressed) {
    throw new NoiseProtocolError("compression changed inside record");
  }
  if (chunk.totalLength !== assembly.totalLength) {
    throw new NoiseProtocolError("frame length changed inside record");
  }
  return appendChunk(assembly, chunk);
}

function appendChunk(assembly: RecordAssembly, chunk: Chunk): RecordAssembly {
  const isLastExpected = assembly.index === assembly.expectedChunks - 1;
  if (chunk.isFinal !== isLastExpected) throw new NoiseProtocolError("FINAL flag mismatch");
  const expectedData = isLastExpected
    ? assembly.totalLength - assembly.index * MAX_CHUNK_DATA_BYTES
    : MAX_CHUNK_DATA_BYTES;
  if (chunk.data.byteLength !== expectedData) throw new NoiseProtocolError("chunk size mismatch");
  assembly.frame.set(chunk.data, assembly.written);
  assembly.written += chunk.data.byteLength;
  assembly.index += 1;
  return assembly;
}

function decodeKind(byte: number): FrameKind {
  if (byte === KIND_TEXT) return "text";
  if (byte === KIND_BINARY) return "binary";
  throw new NoiseProtocolError("invalid frame kind");
}

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function writeU16(target: Uint8Array, offset: number, value: number): void {
  view(target).setUint16(offset, value);
}

function readU16(source: Uint8Array, offset: number): number {
  return view(source).getUint16(offset);
}

function writeU32(target: Uint8Array, offset: number, value: number): void {
  view(target).setUint32(offset, value);
}

function readU32(source: Uint8Array, offset: number): number {
  return view(source).getUint32(offset);
}
