import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import type { EditStore, EditWriteRequest } from "@oh-my-pi/pi-natives";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as PlatformError from "effect/PlatformError";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import { ActionFailed } from "@usepico/kernel-api";
import { outputLimit, snapshotLimit } from "./limits.ts";
import { type Place, resolve, shown } from "./paths.ts";
import { onDisk, type Reads } from "./reads.ts";
import { natives } from "./natives.ts";
import { kindOf, unreadable } from "./unreadable.ts";
import { largeFile } from "./window.ts";
import { type Replacer, replaceable } from "./write.ts";

const encodeArgs = Schema.encodeSync(
  Schema.fromJsonString(Schema.Struct({ input: Schema.String })),
);

const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";

const failsAs =
  (what: string) =>
  <A, R>(effect: Effect.Effect<A, PlatformError.PlatformError, R>) =>
    Effect.mapError(effect, ({ message }) => ActionFailed.failed(`${what}: ${message}`));

// A write that fails part way, as on a full disk, leaves the file it writes cut short; a rename of a
// finished copy onto path does not.
const placed = (path: string, bytes: Uint8Array, mode: number) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const staged = `${parentOf(path)}/.pico-files-${(yield* Random.nextInt).toString(36)}`;
    yield* fs.writeFile(staged, new Uint8Array(), { flag: "wx", mode: 0o600 });
    yield* Effect.gen(function* () {
      yield* fs.writeFile(staged, bytes);
      yield* fs.chmod(staged, mode);
      yield* fs.rename(staged, path);
    }).pipe(Effect.tapError(() => Effect.ignore(fs.remove(staged))));
  });

const modeOf = (path: string) =>
  Effect.map(
    Effect.flatMap(FileSystem.FileSystem, (fs) => fs.stat(path)),
    ({ mode }) => mode & 0o7777,
  );

interface Checked {
  readonly target: string | undefined;
  readonly moveTo: string | undefined;
}

const sameFiles = (place: Place, checked: Checked, request: EditWriteRequest) =>
  Effect.gen(function* () {
    const path = yield* resolve(place, request.path);
    const moveTo = request.moveTo === undefined ? undefined : yield* resolve(place, request.moveTo);
    const named = (file: string | undefined) =>
      file === undefined ? "no file" : shown(place, file);
    for (const [ours, theirs] of [
      [checked.target, path],
      [checked.moveTo, moveTo],
    ] as const)
      if (ours !== theirs)
        return yield* ActionFailed.failed(
          `pico/files-tools checked ${named(ours)}, but the edit engine read the header as ${named(theirs)}, so nothing was written. Write the header as \`read\` shows it.`,
        );
  });

const writeRequest = (
  place: Place,
  checked: Checked,
  request: EditWriteRequest,
  removed: (text: string) => void,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* sameFiles(place, checked, request);
    const { path, moveTo } = request;
    const content = request.content ?? "";
    if (request.op === "delete")
      yield* Effect.gen(function* () {
        removed(yield* fs.readFileString(path));
        yield* fs.remove(path);
      }).pipe(failsAs(`${shown(place, path)} could not be deleted`));
    else if (request.op === "move" && moveTo !== undefined) {
      const before = yield* Effect.gen(function* () {
        const replaced = (yield* fs.exists(moveTo))
          ? { bytes: yield* fs.readFile(moveTo), mode: yield* modeOf(moveTo) }
          : undefined;
        yield* fs.makeDirectory(parentOf(moveTo), { recursive: true });
        yield* placed(moveTo, new TextEncoder().encode(content), yield* modeOf(path));
        return replaced;
      }).pipe(
        failsAs(
          `${shown(place, moveTo)} could not be written, so ${shown(place, path)} was not moved`,
        ),
      );
      yield* fs.remove(path).pipe(
        Effect.tapError(() =>
          Effect.ignore(
            before === undefined ? fs.remove(moveTo) : placed(moveTo, before.bytes, before.mode),
          ),
        ),
        failsAs(
          `${shown(place, path)} could not be removed, so it was not moved to ${shown(place, moveTo)}`,
        ),
      );
    } else
      yield* fs
        .writeFileString(path, content)
        .pipe(failsAs(`${shown(place, path)} could not be written`));
    return { written: content };
  });

const byMove: Replacer = { name: "`MV`", retry: "then send the MV again" };

const cut = (diff: string) =>
  diff.length > outputLimit
    ? `${diff.slice(0, outputLimit)}\n[diff cut: ${outputLimit} of ${diff.length} characters shown]`
    : diff;

const unquoted = (path: string) => /^(["'])(?<inner>.*)\1$/su.exec(path)?.groups?.["inner"] ?? path;

const headerOf = (line: string) => {
  const body = line.slice(1, line.endsWith("]") ? -1 : undefined);
  const at = body.lastIndexOf("#");
  const tag =
    at < 0
      ? ""
      : body
          .slice(at + 1)
          .trim()
          .toUpperCase();
  return {
    path: unquoted((at < 0 ? body : body.slice(0, at)).trim()),
    tag: /^[0-9A-F]{4}$/u.test(tag) ? tag : undefined,
  };
};

// The edit engine takes a row that starts with `[` as a file header, brackets in its path included,
// and strips quotes around the path; editInspect drops a header with a `]` in its path and keeps
// the quotes, so pico/files-tools reads the headers itself.
const headersOf = (input: string) =>
  input
    .replace(/^\uFEFF/u, "")
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.startsWith("["))
    .map(headerOf);

const patchArgs = (place: Place, input: string) =>
  Effect.gen(function* () {
    const args = encodeArgs({ input });
    const headers = headersOf(input);
    if (headers.length > 1)
      return yield* ActionFailed.failed(
        `This patch has ${headers.length} sections, for ${headers.map(({ path }) => path).join(", ")}; send one \`[PATH#TAG]\` section per edit.`,
      );
    const { fileOps } = yield* Effect.try({
      try: () => natives().editInspect("hashline", args),
      catch: (cause) => ActionFailed.failed(String(cause)),
    });
    const [header] = headers;
    const move = fileOps.find(({ kind }) => kind === "move")?.to;
    return {
      args,
      target: header === undefined ? undefined : yield* resolve(place, header.path),
      tag: header?.tag,
      move: move === undefined ? undefined : { given: move, path: yield* resolve(place, move) },
    };
  });

const unchangedSince = (
  place: Place,
  store: EditStore,
  path: string | undefined,
  tag: string | undefined,
) =>
  Effect.gen(function* () {
    const disk = path === undefined ? undefined : onDisk(path);
    if (path === undefined || tag === undefined || disk === undefined) return;
    if (disk.tag === tag && (store.byHashText(path, tag) ?? disk.text) === disk.text) return;
    return yield* ActionFailed.failed(
      `${shown(place, path)} has changed on disk since the read that showed #${tag}. Show it again with \`read\`, then edit with the tag that read shows.`,
    );
  });

export const edit = (place: Place, reads: Reads, input: string) =>
  Effect.gen(function* () {
    const { store, checked: enforce } = reads;
    const { args, target, tag: given, move } = yield* patchArgs(place, input);
    if (target !== undefined && (yield* kindOf(target)) === "special")
      return yield* unreadable(target, shown(place, target));
    if (target?.endsWith(".ipynb"))
      return yield* ActionFailed.failed(
        `${shown(place, target)} is a Jupyter notebook, which edit cannot change. Replace the whole file with \`write\`.`,
      );
    if (target !== undefined && (yield* largeFile(target)) !== undefined)
      return yield* ActionFailed.failed(
        `${shown(place, target)} is larger than ${snapshotLimit / 1024 / 1024} MiB, too large to edit.`,
      );
    yield* unchangedSince(place, store, target, given);
    if (move !== undefined) yield* replaceable(reads, move.path, move.given, byMove);
    const context = yield* Effect.context<FileSystem.FileSystem>();
    let deleted = "";
    const outcome = yield* Effect.acquireUseRelease(
      Effect.sync(
        () =>
          new (natives().EditSession)(store, {
            cwd: place.cwd ?? "",
            mode: "hashline",
            allowFuzzy: true,
            fuzzyThreshold: 0.95,
            enforceSeenLines: enforce,
            maxColumns: outputLimit,
            blockAutoGenerated: true,
            planActive: false,
            urlSchemes: [],
            urlAliasSchemes: [],
            planWritableRoots: [],
            homeDir: place.home,
            rawInput: false,
          }),
      ),
      (session) =>
        Effect.tryPromise({
          try: () => {
            session.setArgsJson(args);
            session.finish();
            return session.apply({ lspFlush: false }, (_error, request) =>
              Effect.runPromiseWith(context)(
                writeRequest(place, { target, moveTo: move?.path }, request, (text) => {
                  deleted = text;
                }).pipe(
                  // pi-natives reads the message of a plain Error only; it shows any other rejection as "JavaScript Error".
                  Effect.mapError(({ message }) => new Error(message)),
                  Effect.orDie,
                ),
              ),
            );
          },
          catch: (cause) => ActionFailed.failed(String(cause)),
        }),
      (session) => Effect.sync(() => session.close()),
    );
    const [file] = outcome.files;
    if (outcome.isError || file === undefined) return yield* ActionFailed.failed(outcome.text);
    if (file.op === "delete")
      return {
        path: file.path,
        diff: cut(natives().editDiffString(deleted, "").diff),
        text: `Deleted ${shown(place, file.path)}.`,
      };
    const path = file.moveTo ?? file.path;
    const tag = store.headHash(path);
    if (tag === null) return yield* Effect.die(new Error(`pi-natives recorded no tag for ${path}`));
    return { path, tag, diff: file.diff, text: outcome.text };
  }).pipe(Effect.provide(BunFileSystem.layer));
