import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import type { EditStore } from "@oh-my-pi/pi-natives";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { ActionFailed } from "@usepico/kernel-api";
import { outputLimit, snapshotLimit } from "./limits.ts";
import { natives } from "./natives.ts";
import { type Place, resolve, shown } from "./paths.ts";
import { onDisk, type Reads } from "./reads.ts";
import { kindOf, unreadable } from "./unreadable.ts";
import { fileLines, largeFile } from "./window.ts";

export interface WriteInput {
  readonly path: string;
  readonly content: string;
}

export interface Replacer {
  readonly name: string;
  readonly retry: string;
}

export const byWrite: Replacer = {
  name: "`write`",
  retry: "then write again, or change part of it with `edit`",
};

const readInFull = (store: EditStore, path: string, given: string, by: Replacer) =>
  Effect.gen(function* () {
    if ((yield* largeFile(path)) !== undefined)
      return yield* ActionFailed.failed(
        `${given} is larger than ${snapshotLimit / 1024 / 1024} MiB, too large for ${by.name} to replace.`,
      );
    const disk = onDisk(path);
    if (disk === undefined || disk.text === null) return yield* unreadable(path, given);
    const { tag: current, text: before } = disk;
    if (store.byHashText(path, current) !== before)
      return yield* ActionFailed.failed(
        `${given} already exists and this session has not read its current version. Show it with \`read\`, ${by.retry}.`,
      );
    const seen = new Set(store.seenLines(path, current));
    const unseen = fileLines(before).findIndex((_, index) => !seen.has(index + 1)) + 1;
    if (unseen > 0)
      return yield* ActionFailed.failed(
        `This session has not seen line ${unseen} of ${given}, and ${by.name} replaces the whole file. Show the rest with \`read\` (offset=${unseen}), ${by.retry}. A line longer than ${outputLimit} characters cannot be shown in full.`,
      );
  });

export const replaceable = ({ store, checked }: Reads, path: string, given: string, by: Replacer) =>
  Effect.gen(function* () {
    const kind = yield* kindOf(path);
    if (kind === "directory" || kind === "special") return yield* unreadable(path, given);
    if (kind !== "missing" && checked) yield* readInFull(store, path, given, by);
    return kind;
  });

const failure = (error: { readonly message: string }) => ActionFailed.failed(error.message);

export const write = (place: Place, reads: Reads, input: WriteInput) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { store } = reads;
    const path = yield* resolve(place, input.path);
    const kind = yield* replaceable(reads, path, input.path, byWrite);
    yield* fs
      .makeDirectory(path.slice(0, path.lastIndexOf("/")) || "/", { recursive: true })
      .pipe(Effect.mapError(failure));
    yield* fs.writeFileString(path, input.content).pipe(Effect.mapError(failure));
    const lines = input.content.split("\n").length - (input.content.endsWith("\n") ? 1 : 0);
    const tag = store.recordSnapshot(
      path,
      input.content,
      Array.from({ length: lines }, (_, index) => index + 1),
    );
    const display = shown(place, path);
    const bytes = new TextEncoder().encode(input.content).length;
    return {
      path,
      tag,
      created: kind === "missing",
      text: `${natives().hashlineFormatHeader(display, tag)}\nWrote ${bytes} bytes to ${display}`,
    };
  }).pipe(Effect.provide(BunFileSystem.layer));
