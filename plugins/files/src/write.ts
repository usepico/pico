import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { EditStore, hashlineFormatHeader } from "@oh-my-pi/pi-natives";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { ActionFailed } from "@pico/kernel-api";
import { outputLimit } from "./limits.ts";
import { type Place, resolve, shown } from "./paths.ts";
import { fileLines } from "./read.ts";
import type { Reads } from "./reads.ts";
import { kindOf, unreadable } from "./unreadable.ts";

export interface WriteInput {
  readonly path: string;
  readonly content: string;
}

// Fails unless the session's latest read of path shows its current content, every line of it.
const readInFull = (store: EditStore, path: string, given: string) =>
  Effect.gen(function* () {
    const disk = new EditStore();
    const current = disk.recordSnapshotFile(path);
    const before = disk.headText(path);
    disk.close();
    if (current === null || before === null) return yield* unreadable(path, given);
    if (current !== store.headHash(path))
      return yield* ActionFailed.failed(
        `${given} already exists and this session has not read its current version. Show it with \`read\`, then write again, or change part of it with \`edit\`.`,
      );
    const seen = new Set(store.seenLines(path, current));
    const unseen = fileLines(before).findIndex((_, index) => !seen.has(index + 1)) + 1;
    if (unseen > 0)
      return yield* ActionFailed.failed(
        `This session has not seen line ${unseen} of ${given}, and \`write\` replaces the whole file. Show the rest with \`read\` (offset=${unseen}), then write again, or change part of it with \`edit\`. A line longer than ${outputLimit} characters cannot be shown in full.`,
      );
  });

const failure = (error: { readonly message: string }) => ActionFailed.failed(error.message);

export const write = (place: Place, { store, checked }: Reads, input: WriteInput) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* resolve(place, input.path);
    const kind = yield* kindOf(path);
    if (kind === "directory") return yield* unreadable(path, input.path);
    if (kind !== "missing" && checked) yield* readInFull(store, path, input.path);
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
      text: `${hashlineFormatHeader(display, tag)}\nWrote ${bytes} bytes to ${display}`,
    };
  }).pipe(Effect.provide(BunFileSystem.layer));
