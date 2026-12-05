import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as PubSub from "effect/PubSub";
import * as Random from "effect/Random";
import * as Result from "effect/Result";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { ActionFailed, type PluginId } from "@pico/plugin-api";
import { type PicoToml, parsedToml } from "./pico-toml.ts";
import type { Revision } from "./api/revision.ts";
import type { WriteResult } from "./api/write-result.ts";
import { revisionOf } from "./revision.ts";
import { tableEdited } from "./table-edit.ts";
import { canonical } from "./toml-value.ts";

interface Text {
  readonly exists: boolean;
  readonly text: string;
  readonly utf8: boolean;
}

interface Snapshot extends Text {
  readonly toml: PicoToml;
}

export type Change =
  | { readonly _tag: "Stale" }
  | { readonly _tag: "Write"; readonly table: Readonly<Record<string, unknown>> };

const isNotFound = (error: PlatformError.PlatformError) => error.reason._tag === "NotFound";

const newFileMode = 0o600;

const byteOrderMark = "\uFEFF";

const markOf = (text: string) => (text.startsWith(byteOrderMark) ? byteOrderMark : "");

const strictly = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const leniently = new TextDecoder("utf-8", { ignoreBOM: true });

const decoded = (bytes: Uint8Array): Text => {
  const strict = Result.try(() => strictly.decode(bytes));
  return Result.match(strict, {
    onSuccess: (text) => ({ exists: true, text, utf8: true }),
    onFailure: () => ({ exists: true, text: leniently.decode(bytes), utf8: false }),
  });
};

const temporaryBeside = (target: string) =>
  Effect.map(
    Random.nextIntBetween(0, 2 ** 32, { halfOpen: true }),
    (draw) => `${target}.${draw.toString(16)}.tmp`,
  );

export const configFile = (fs: FileSystem.FileSystem, path: Path.Path, file: string) =>
  Effect.gen(function* () {
    const lock = yield* Semaphore.make(1);
    const writes = yield* PubSub.sliding<void>({ capacity: 1, replay: 1 });
    const wrote = PubSub.publish(writes, undefined);
    yield* wrote;
    const failed = (error: { readonly message: string }) =>
      ActionFailed.failed(`${file}: ${error.message}`);
    const textNow: Effect.Effect<Text, ActionFailed> = fs.readFile(file).pipe(
      Effect.map(decoded),
      Effect.catchIf(isNotFound, () => Effect.succeed({ exists: false, text: "", utf8: true })),
      Effect.mapError(failed),
    );
    const snapshotOf = (now: Text): Effect.Effect<Snapshot, ActionFailed> =>
      Result.match(parsedToml(file, now.text.slice(markOf(now.text).length)), {
        onSuccess: (toml) => Effect.succeed({ ...now, toml }),
        onFailure: (bad) => Effect.fail(ActionFailed.failed(bad.message)),
      });
    const read = Effect.flatMap(textNow, snapshotOf);

    const vacant = fs.lstat(file).pipe(
      Effect.as(false),
      Effect.catchIf(isNotFound, () => Effect.succeed(true)),
    );

    const appeared = Effect.gen(function* () {
      if (yield* vacant) return undefined;
      const now = yield* textNow;
      if (now.exists) return now;
      const link = yield* fs.readLink(file);
      return yield* ActionFailed.failed(
        `${file}: the host left the link as it was, because it links to ${link}, which does not exist`,
      );
    });

    const replaced = (before: Text, text: string): Effect.Effect<Text | undefined, ActionFailed> =>
      Effect.gen(function* () {
        if (!before.exists) {
          const theirs = yield* appeared;
          if (theirs !== undefined) return theirs;
        }
        const target = before.exists ? yield* fs.realPath(file) : file;
        const mode = before.exists ? (yield* fs.stat(target)).mode & 0o777 : newFileMode;
        yield* fs.makeDirectory(path.dirname(target), { recursive: true });
        const temporary = yield* temporaryBeside(target);
        const removed = fs.remove(temporary).pipe(Effect.ignore);
        yield* Effect.scoped(
          Effect.flatMap(fs.open(temporary, { flag: "wx", mode }), (handle) =>
            Effect.gen(function* () {
              yield* fs.chmod(temporary, mode);
              yield* handle.writeAll(new TextEncoder().encode(text));
              yield* handle.sync;
            }).pipe(Effect.onError(() => removed)),
          ),
        );
        return yield* Effect.gen(function* () {
          const resolved = before.exists
            ? yield* fs.realPath(file)
            : (yield* vacant)
              ? file
              : undefined;
          const now = yield* textNow;
          const changed =
            now.exists !== before.exists ||
            !now.utf8 ||
            now.text !== before.text ||
            resolved !== target;
          if (changed) return yield* Effect.as(removed, now);
          yield* fs.rename(temporary, target).pipe(Effect.uninterruptible, Effect.ensuring(wrote));
          return undefined;
        }).pipe(Effect.onError(() => removed));
      }).pipe(Effect.mapError((error) => (error instanceof ActionFailed ? error : failed(error))));

    const writeTable = (
      id: PluginId,
      change: (current: unknown) => Effect.Effect<Change, ActionFailed>,
    ): Effect.Effect<WriteResult, ActionFailed> =>
      lock.withPermit(
        Effect.gen(function* () {
          const before = yield* read;
          if (!before.utf8)
            return yield* Effect.fail(
              ActionFailed.failed(`${file}: the host left it as it was, because it is not UTF-8`),
            );
          const current = before.toml.plugins.get(id);
          const conflict = (revision: Revision): WriteResult => ({ _tag: "Conflict", revision });
          const wanted = yield* change(current);
          if (wanted._tag === "Stale") return conflict(revisionOf(current));
          const written: WriteResult = { _tag: "Written", revision: revisionOf(wanted.table) };
          if (canonical(wanted.table) === canonical(current ?? {})) return written;
          const mark = markOf(before.text);
          const text = yield* Result.match(
            tableEdited(before.text.slice(mark.length), id, wanted.table),
            {
              onSuccess: (edited) => Effect.succeed(`${mark}${edited}`),
              onFailure: (problem) =>
                Effect.fail(
                  ActionFailed.failed(
                    `${file}: the host left it as it was, because ${problem}; edit the file by hand to make this change`,
                  ),
                ),
            },
          );
          const changed = yield* replaced(before, text);
          if (changed === undefined) return written;
          const now = yield* snapshotOf(changed);
          return conflict(revisionOf(now.toml.plugins.get(id)));
        }),
      );

    return { read, writeTable, written: Stream.fromPubSub(writes) };
  });

export type ConfigFile = Effect.Success<ReturnType<typeof configFile>>;
