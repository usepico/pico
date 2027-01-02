// @effect-diagnostics nodeBuiltinImport:off
import { createHash } from "node:crypto";
import {
  chmodSync,
  constants,
  createReadStream,
  createWriteStream,
  lstatSync,
  readdirSync,
  mkdirSync,
  renameSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { copyFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { decompressor } from "./compression.ts";
import { ReleaseBlobError } from "./error.ts";
import type { BlobPart, Entry, Index } from "./index-format.ts";
import { scanTree } from "./tree.ts";

// Reads `length` bytes of the blob from `offset`. Fewer bytes mean that the blob ends there.
export type ReadBlob = (offset: number, length: number) => Promise<Uint8Array>;

export interface Part {
  // The folder of the index to rebuild, such as "release".
  readonly prefix: string;
  // Where its files go. It must not exist.
  readonly into: string;
  // A folder laid out like `prefix`, whose files may be reused when their bytes match.
  readonly installed?: string;
}

export interface Rebuilt {
  readonly requests: number;
  readonly blobBytes: number;
  readonly fetched: number;
  readonly reused: number;
}

const joinGap = 64 * 1024;
const runCap = 32 * 1024 * 1024;
const parallelRuns = 4;

interface Member {
  readonly rel: string;
  readonly entry: Entry;
}

interface Job {
  readonly path: string;
  readonly rel: string;
  readonly mode: number;
  readonly blob: number;
}

const hashFile = async (path: string): Promise<string> => {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
};

const members = (index: Index, prefix: string): ReadonlyArray<Member> => {
  const root = index.entries.find((entry) => entry.path === prefix);
  if (root?.type !== "dir") throw new ReleaseBlobError(prefix, "is not a folder of the index");
  return index.entries.flatMap((entry) =>
    entry.path.startsWith(`${prefix}/`)
      ? [{ rel: entry.path.slice(prefix.length + 1), entry }]
      : [],
  );
};

const unpacking = (file: string, part: BlobPart): Transform => {
  const hash = createHash("sha256");
  let size = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      if (size > part.size)
        return done(
          new ReleaseBlobError(file, `has more than the ${part.size} bytes that the index gives`),
        );
      hash.update(chunk);
      done(null, chunk);
    },
    flush(done) {
      if (size !== part.size)
        return done(
          new ReleaseBlobError(
            file,
            `has ${size} bytes, not the ${part.size} that the index gives`,
          ),
        );
      if (hash.digest("hex") !== part.sha256)
        return done(
          new ReleaseBlobError(file, "has bytes that differ from the SHA-256 in the index"),
        );
      done();
    },
  });
};

const unpack = async (
  file: string,
  part: BlobPart,
  packed: Uint8Array,
  to: string,
): Promise<void> => {
  try {
    await pipeline(
      Readable.from([packed]),
      decompressor(),
      unpacking(file, part),
      createWriteStream(to, { flags: "wx" }),
    );
  } catch (cause) {
    if (cause instanceof ReleaseBlobError) throw cause;
    throw new ReleaseBlobError(
      file,
      `cannot be unpacked from the blob: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
};

const copyChecked = async (
  from: string,
  to: string,
  file: string,
  sha256: string,
): Promise<void> => {
  await copyFile(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  if ((await hashFile(to)) !== sha256)
    throw new ReleaseBlobError(
      file,
      `has bytes that differ from the SHA-256 in the index after it was copied from ${from}`,
    );
};

const installedFiles = async (
  dirs: ReadonlyArray<string>,
  sizes: ReadonlySet<number>,
): Promise<ReadonlyMap<string, string>> => {
  const found = new Map<string, string>();
  for (const dir of dirs)
    for (const scanned of scanTree(dir, "installed"))
      if (scanned.type === "file" && sizes.has(scanned.size)) {
        const sha256 = await hashFile(scanned.absolute).catch(() => undefined);
        if (sha256 !== undefined && !found.has(sha256)) found.set(sha256, scanned.absolute);
      }
  return found;
};

// Runs of blobs that lie close together, so that one request fetches each run.
const runsOf = (
  parts: ReadonlyArray<BlobPart>,
  wanted: ReadonlyArray<number>,
): ReadonlyArray<ReadonlyArray<number>> => {
  const runs: number[][] = [];
  for (const at of wanted.toSorted((a, b) => (parts[a]?.offset ?? 0) - (parts[b]?.offset ?? 0))) {
    const part = parts[at];
    const run = runs.at(-1);
    const first = run === undefined ? undefined : parts[run[0] ?? 0];
    const last = run === undefined ? undefined : parts[run.at(-1) ?? 0];
    if (part === undefined) continue;
    if (
      run !== undefined &&
      first !== undefined &&
      last !== undefined &&
      part.offset - (last.offset + last.length) <= joinGap &&
      part.offset + part.length - first.offset <= runCap
    )
      run.push(at);
    else runs.push([at]);
  }
  return runs;
};

// A crash after the last chmods leaves folders that even their owner cannot write, and rmSync cannot empty those.
const removePartial = (path: string): void => {
  if (lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true) {
    chmodSync(path, 0o700);
    for (const name of readdirSync(path)) removePartial(join(path, name));
  }
  rmSync(path, { recursive: true, force: true });
};

// Rebuilds each part into a folder beside its destination, and renames the folders into place only once every file
// is there and checked. Nothing exists under a destination unless its part is complete. The files are written and
// checked first, and the links made last, so that no write goes through a link.
export const rebuild = async (options: {
  readonly index: Index;
  readonly readBlob: ReadBlob;
  readonly parts: ReadonlyArray<Part>;
}): Promise<Rebuilt> => {
  const { index, readBlob, parts } = options;
  const plans = parts.map((part) => {
    if (lstatSync(part.into, { throwIfNoEntry: false }) !== undefined)
      throw new ReleaseBlobError(
        part.into,
        "already exists, and a rebuild never writes into an existing folder",
      );
    return { part, temp: `${part.into}.partial`, members: members(index, part.prefix) };
  });
  const roots = plans.map(({ part, temp }) => ({
    temp,
    entry: index.entries.find((entry) => entry.path === part.prefix),
  }));
  try {
    const jobs: Job[] = [];
    for (const { part, temp, members: inside } of plans) {
      removePartial(temp);
      mkdirSync(dirname(part.into), { recursive: true });
      mkdirSync(temp);
      for (const { rel, entry } of inside) {
        if (entry.type === "dir") mkdirSync(join(temp, rel));
        else if (entry.type === "file")
          jobs.push({
            path: join(temp, rel),
            rel: `${part.prefix}/${rel}`,
            mode: entry.mode,
            blob: entry.blob,
          });
      }
    }
    const primary = new Map<number, Job>();
    for (const job of jobs) if (!primary.has(job.blob)) primary.set(job.blob, job);
    const sizes = new Set([...primary.keys()].map((at) => index.blobs[at]?.size ?? -1));
    const installed = await installedFiles(
      plans.flatMap(({ part }) => (part.installed === undefined ? [] : [part.installed])),
      sizes,
    );
    const source = new Map<number, string>();
    const fetch: number[] = [];
    for (const at of primary.keys()) {
      const held = installed.get(index.blobs[at]?.sha256 ?? "");
      if (held === undefined) fetch.push(at);
      else source.set(at, held);
    }
    let requests = 0;
    let blobBytes = 0;
    const queue = [...runsOf(index.blobs, fetch)];
    const fetchRun = async (run: ReadonlyArray<number>) => {
      const start = index.blobs[run[0] ?? 0]?.offset ?? 0;
      const last = index.blobs[run.at(-1) ?? 0];
      const length = (last?.offset ?? 0) + (last?.length ?? 0) - start;
      const bytes = await readBlob(start, length);
      requests++;
      blobBytes += bytes.length;
      for (const at of run) {
        const part = index.blobs[at];
        const job = primary.get(at);
        if (part === undefined || job === undefined) continue;
        const end = part.offset + part.length - start;
        if (bytes.length < end)
          throw new ReleaseBlobError(
            job.rel,
            `is cut short: the blob ends at byte ${start + bytes.length}, and its bytes end at ${part.offset + part.length}`,
          );
        await unpack(job.rel, part, bytes.subarray(part.offset - start, end), job.path);
      }
    };
    const settled = await Promise.allSettled(
      Array.from({ length: parallelRuns }, async () => {
        try {
          for (let run = queue.shift(); run !== undefined; run = queue.shift()) await fetchRun(run);
        } catch (error) {
          queue.length = 0;
          throw error;
        }
      }),
    );
    const failed = settled.find((result) => result.status === "rejected");
    if (failed !== undefined) throw failed.reason;
    for (const job of jobs) {
      const part = index.blobs[job.blob];
      const from = source.get(job.blob) ?? primary.get(job.blob)?.path;
      if (part === undefined || from === undefined || from === job.path) continue;
      await copyChecked(from, job.path, job.rel, part.sha256);
    }
    for (const { temp, members: inside } of plans)
      for (const { rel, entry } of inside)
        if (entry.type === "link")
          symlinkSync(
            process.platform === "win32" ? entry.target.replaceAll("/", "\\") : entry.target,
            join(temp, rel),
            entry.dir ? "dir" : "file",
          );
    for (const job of jobs) chmodSync(job.path, job.mode);
    for (const { temp, members: inside } of plans)
      for (const { rel, entry } of inside.toReversed())
        if (entry.type === "dir") chmodSync(join(temp, rel), entry.mode);
    for (const { temp, entry } of roots) if (entry?.type === "dir") chmodSync(temp, entry.mode);
    for (const { part, temp } of plans) renameSync(temp, part.into);
    return { requests, blobBytes, fetched: fetch.length, reused: source.size };
  } catch (error) {
    for (const { temp } of roots) removePartial(temp);
    throw error;
  }
};
