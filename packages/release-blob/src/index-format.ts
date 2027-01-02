import * as Schema from "effect/Schema";
import { compress, decompress } from "./compression.ts";
import { ReleaseBlobError } from "./error.ts";
import { foldKey, linkProblem, parentOf, pathProblem } from "./names.ts";

export type Entry =
  | { readonly path: string; readonly type: "dir"; readonly mode: number }
  | { readonly path: string; readonly type: "file"; readonly mode: number; readonly blob: number }
  | {
      readonly path: string;
      readonly type: "link";
      readonly target: string;
      readonly dir: boolean;
    };

export interface BlobPart {
  readonly sha256: string;
  readonly offset: number;
  readonly length: number;
  readonly size: number;
}

declare const checked: unique symbol;

export interface Index {
  readonly [checked]: true;
  readonly entries: ReadonlyArray<Entry>;
  readonly blobs: ReadonlyArray<BlobPart>;
}

const EntrySchema = Schema.Union([
  Schema.Struct({ path: Schema.String, type: Schema.Literal("dir"), mode: Schema.Finite }),
  Schema.Struct({
    path: Schema.String,
    type: Schema.Literal("file"),
    mode: Schema.Finite,
    blob: Schema.Finite,
  }),
  Schema.Struct({
    path: Schema.String,
    type: Schema.Literal("link"),
    target: Schema.String,
    dir: Schema.Boolean,
  }),
]);

const IndexSchema = Schema.Struct({
  entries: Schema.Array(EntrySchema),
  blobs: Schema.Array(
    Schema.Struct({
      sha256: Schema.String,
      offset: Schema.Finite,
      length: Schema.Finite,
      size: Schema.Finite,
    }),
  ),
});

const decodeShape = Schema.decodeUnknownSync(IndexSchema);

const maxIndexBytes = 1024 ** 3;

const isCount = (value: number, max: number): boolean =>
  Number.isSafeInteger(value) && value >= 0 && value <= max;

export const checkIndex = (
  entries: ReadonlyArray<Entry>,
  blobs: ReadonlyArray<BlobPart>,
): Index => {
  const kinds = new Map<string, Entry["type"]>();
  const folded = new Map<string, string>();
  blobs.forEach((part, at) => {
    const bad = (problem: string) => new ReleaseBlobError(`blob ${at}`, problem);
    if (!/^[0-9a-f]{64}$/u.test(part.sha256)) throw bad("has no SHA-256 of 64 hex digits");
    if (
      !isCount(part.offset, Number.MAX_SAFE_INTEGER) ||
      !isCount(part.length, Number.MAX_SAFE_INTEGER) ||
      !isCount(part.size, Number.MAX_SAFE_INTEGER) ||
      part.length === 0
    )
      throw bad("has an offset, length or size that is not a count of bytes");
  });
  for (const entry of entries) {
    const { path } = entry;
    const problem = pathProblem(path);
    if (problem !== undefined) throw new ReleaseBlobError(path, problem);
    const key = foldKey(path);
    const clash = folded.get(key);
    if (clash !== undefined)
      throw new ReleaseBlobError(
        path,
        `names the same file as ${clash} on a case-insensitive or Unicode-normalizing file system`,
      );
    folded.set(key, path);
    const parent = parentOf(path);
    if (parent === "") {
      if (entry.type !== "dir")
        throw new ReleaseBlobError(path, "is not a folder, and only folders may sit at the top");
    } else {
      const kind = kinds.get(parent);
      if (kind === undefined)
        throw new ReleaseBlobError(path, `has no entry for its folder ${parent} before it`);
      if (kind !== "dir")
        throw new ReleaseBlobError(path, `is below ${parent}, which is a ${kind} and not a folder`);
    }
    if (entry.type === "link") {
      const bad = linkProblem(path, entry.target);
      if (bad !== undefined) throw new ReleaseBlobError(path, bad);
    } else if (!isCount(entry.mode, 0o777)) {
      throw new ReleaseBlobError(
        path,
        `has the mode ${entry.mode}, which is not between 0 and 0o777`,
      );
    }
    if (entry.type === "dir" && (entry.mode & 0o700) !== 0o700)
      throw new ReleaseBlobError(
        path,
        `is a folder with the mode ${entry.mode.toString(8)}, and its owner must be able to read, write and enter it`,
      );
    if (entry.type === "file" && blobs[entry.blob] === undefined)
      throw new ReleaseBlobError(path, `names blob ${entry.blob}, which the index does not list`);
    kinds.set(path, entry.type);
  }
  return { entries, blobs } as unknown as Index;
};

export const encodeIndex = (index: Index): Uint8Array =>
  compress(
    new TextEncoder().encode(JSON.stringify({ entries: index.entries, blobs: index.blobs })),
  );

export const decodeIndex = (bytes: Uint8Array): Index => {
  let shape: typeof IndexSchema.Type;
  try {
    const json: unknown = JSON.parse(new TextDecoder().decode(decompress(bytes, maxIndexBytes)));
    shape = decodeShape(json);
  } catch (cause) {
    throw new ReleaseBlobError(
      "the index",
      `cannot be read: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
  return checkIndex(shape.entries, shape.blobs);
};
