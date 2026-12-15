import { hashlineFileHash } from "@oh-my-pi/pi-natives";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { outputLimit, snapshotLimit } from "./limits.ts";

export const largeFile = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.stat(path)).pipe(
    Effect.map((info) => (Number(info.size) > snapshotLimit ? info : undefined)),
    Effect.orElseSucceed(() => undefined),
  );

// pi-natives tags a file of at most 64 MiB; a larger one gets a tag of its size and modification
// time, which changes when the file does.
export const statTag = (info: FileSystem.File.Info) =>
  hashlineFileHash(`${info.size} ${Option.getOrUndefined(info.mtime)?.getTime() ?? ""}`);

export interface Window {
  readonly lines: ReadonlyArray<string>;
  readonly firstLength: number;
  readonly total: number | undefined;
  readonly more: boolean;
}

export type Windowed = { readonly window: Window } | { readonly pastEnd: number };

export const fileLines = (text: string) =>
  (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");

export const textWindow = (text: string, start: number, limit: number): Windowed => {
  const all = fileLines(text);
  if (start > all.length) return { pastEnd: all.length };
  const end = Math.min(all.length, start - 1 + limit);
  return {
    window: {
      lines: all.slice(start - 1, end),
      firstLength: all[start - 1]?.length ?? 0,
      total: all.length,
      more: end < all.length,
    },
  };
};

class Scanner {
  readonly lines: Array<string> = [];
  firstLength = 0;
  more = false;
  binary = false;
  private line = 1;
  private kept = "";
  private length = 0;
  private size = 0;
  private full = false;
  private carry = "";

  private readonly start: number;
  private readonly limit: number;

  constructor(start: number, limit: number) {
    this.start = start;
    this.limit = limit;
  }

  take(decoded: string, last = false): boolean {
    let text = this.carry + decoded;
    this.carry = !last && text.endsWith("\r") ? "\r" : "";
    if (this.carry !== "") text = text.slice(0, -1);
    const pieces = this.full ? [text] : text.replaceAll("\r\n", "\n").split("\n");
    for (const [at, piece] of pieces.entries()) {
      if (this.full) {
        this.more = piece.length > 0 || at < pieces.length - 1 || this.carry !== "";
        return !this.more;
      }
      if (piece.includes("\u0000")) {
        this.binary = true;
        return false;
      }
      this.length += piece.length;
      if (this.line >= this.start && this.kept.length < outputLimit)
        this.kept += piece.slice(0, outputLimit - this.kept.length);
      if (at < pieces.length - 1) this.endLine();
    }
    return true;
  }

  private endLine() {
    if (this.line >= this.start) {
      if (this.lines.length === 0) this.firstLength = this.length;
      this.lines.push(this.kept);
      this.size += this.kept.length + 1;
      this.full = this.lines.length === this.limit || this.size > outputLimit;
    }
    this.line++;
    this.kept = "";
    this.length = 0;
  }

  total() {
    if (this.length > 0) this.endLine();
    return this.line - 1;
  }

  undecodable() {
    if (this.full) this.more = true;
    else this.binary = true;
  }
}

const decodes = (decoder: TextDecoder, bytes: Uint8Array) => {
  try {
    return decoder.decode(bytes, { stream: true });
  } catch {
    return undefined;
  }
};

const openTail = (bytes: Uint8Array) => {
  for (let back = 1; back <= Math.min(3, bytes.length); back++) {
    const byte = bytes[bytes.length - back] ?? 0;
    if ((byte & 0xc0) !== 0x80) {
      const length = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
      return length > back ? back : 0;
    }
  }
  return 0;
};

const validPrefix = (bytes: Uint8Array, atStart: boolean) => {
  const valid = (end: number) =>
    decodes(new TextDecoder("utf-8", { fatal: true }), bytes.subarray(0, end)) !== undefined;
  let low = 0;
  let high = bytes.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (valid(middle)) low = middle;
    else high = middle - 1;
  }
  return decodes(new TextDecoder("utf-8", { ignoreBOM: !atStart }), bytes.subarray(0, low)) ?? "";
};

export const streamWindow = (path: string, start: number, limit: number) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const scanner = new Scanner(start, limit);
    let pending = new Uint8Array(0);
    let atStart = true;
    const take = (chunk: Uint8Array) => {
      const bytes = new Uint8Array(pending.length + chunk.length);
      bytes.set(pending);
      bytes.set(chunk, pending.length);
      const whole = bytes.subarray(0, bytes.length - openTail(bytes));
      pending = bytes.slice(whole.length);
      const text = decodes(decoder, whole);
      if (text === undefined) {
        if (scanner.take(validPrefix(whole, atStart))) scanner.undecodable();
        return false;
      }
      atStart = false;
      return scanner.take(text);
    };
    yield* fs.stream(path).pipe(Stream.runForEachWhile((chunk) => Effect.sync(() => take(chunk))));
    if (!scanner.binary && !scanner.more) {
      if (pending.length > 0) scanner.undecodable();
      else scanner.take("", true);
    }
    if (scanner.binary) return yield* Effect.fail("binary" as const);
    const total = scanner.more ? undefined : scanner.total();
    if (total !== undefined && start > total) return { pastEnd: total } satisfies Windowed;
    return {
      window: {
        lines: scanner.lines,
        firstLength: scanner.firstLength,
        total,
        more: scanner.more,
      },
    } satisfies Windowed;
  });
