import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import {
  EditSession,
  type EditStore,
  type EditWriteRequest,
  editDiffString,
  editInspect,
} from "@oh-my-pi/pi-natives";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import { ActionFailed } from "@pico/kernel-api";
import { outputLimit } from "./limits.ts";
import { type Place, resolve, shown } from "./paths.ts";
import { onDisk, type Reads } from "./reads.ts";
import { type Replacer, replaceable } from "./write.ts";

const encodeArgs = Schema.encodeSync(
  Schema.fromJsonString(Schema.Struct({ input: Schema.String })),
);

const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";

const failsAs =
  (what: string) =>
  <A, R>(effect: Effect.Effect<A, PlatformError.PlatformError, R>) =>
    Effect.mapError(effect, ({ message }) => ActionFailed.failed(`${what}: ${message}`));

const writeRequest = (place: Place, request: EditWriteRequest, removed: (text: string) => void) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { path, moveTo } = request;
    const content = request.content ?? "";
    if (request.op === "delete")
      yield* Effect.gen(function* () {
        removed(yield* fs.readFileString(path));
        yield* fs.remove(path);
      }).pipe(failsAs(`${shown(place, path)} could not be deleted`));
    else if (request.op === "move" && moveTo !== undefined) {
      const before = yield* Effect.gen(function* () {
        const replaced = (yield* fs.exists(moveTo)) ? yield* fs.readFile(moveTo) : undefined;
        yield* fs.makeDirectory(parentOf(moveTo), { recursive: true });
        yield* fs.writeFileString(moveTo, content);
        return replaced;
      }).pipe(
        failsAs(
          `${shown(place, moveTo)} could not be written, so ${shown(place, path)} was not moved`,
        ),
      );
      yield* fs.remove(path).pipe(
        Effect.tapError(() =>
          Effect.ignore(before === undefined ? fs.remove(moveTo) : fs.writeFile(moveTo, before)),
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

const patchArgs = (place: Place, input: string) =>
  Effect.gen(function* () {
    const args = encodeArgs({ input });
    const { paths, fileOps } = yield* Effect.try({
      try: () => editInspect("hashline", args),
      catch: (cause) => ActionFailed.failed(String(cause)),
    });
    if (paths.length > 1)
      return yield* ActionFailed.failed(
        `This patch has ${paths.length} sections, for ${paths.join(", ")}; send one edit per file.`,
      );
    const [target] = paths;
    const move = fileOps.find(({ kind }) => kind === "move")?.to;
    return {
      args,
      target: target === undefined ? undefined : yield* resolve(place, target),
      move: move === undefined ? undefined : { given: move, path: yield* resolve(place, move) },
    };
  });

const headerTag = (input: string) =>
  /^\[.*#(?<tag>[0-9A-F]{4})\]\s*$/imu.exec(input)?.groups?.["tag"]?.toUpperCase();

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
    const { args, target, move } = yield* patchArgs(place, input);
    yield* unchangedSince(place, store, target, headerTag(input));
    if (move !== undefined) yield* replaceable(reads, move.path, move.given, byMove);
    const context = yield* Effect.context<FileSystem.FileSystem>();
    let deleted = "";
    const outcome = yield* Effect.acquireUseRelease(
      Effect.sync(
        () =>
          new EditSession(store, {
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
                writeRequest(place, request, (text) => {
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
        diff: cut(editDiffString(deleted, "").diff),
        text: `Deleted ${shown(place, file.path)}.`,
      };
    const path = file.moveTo ?? file.path;
    const tag = store.headHash(path);
    if (tag === null) return yield* Effect.die(new Error(`pi-natives recorded no tag for ${path}`));
    return { path, tag, diff: file.diff, text: outcome.text };
  }).pipe(Effect.provide(BunFileSystem.layer));
