// @effect-diagnostics nodeBuiltinImport:off
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import {
  appendFile,
  lstat,
  mkdir,
  readdir,
  rename,
  rm,
  stat,
  symlink,
  unlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { Actions, type Uses } from "@usepico/kernel-api";
import { FilesUiApi } from "@usepico/files-ui/api";
import { recording, seen, withFilesUi } from "../../test/files-ui.ts";

const seedsFrom = (spec: string) =>
  spec.split(",").flatMap((part) => {
    const [from = 0, to = from] = part.split("-").map(Number);
    return Array.from({ length: to - from + 1 }, (_, index) => from + index);
  });

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
};

const watchPaths = ["a/x", "a/y", "a/z", "link/x", "missing/f", "b/x", "a", "link"];
const listPaths = ["a", "link", "b", "missing"];
const folders = ["a", "b", "missing"];
const names = ["x", "y", "z"];

const listedOnDisk = async (folder: string) => {
  const entries: Array<readonly [string, string, number, number]> = [];
  const found = await readdir(folder).catch(() => []);
  for (const name of found) {
    const own = await lstat(`${folder}/${name}`).catch(() => undefined);
    if (own === undefined) continue;
    const stats = own.isSymbolicLink() ? await stat(`${folder}/${name}`).catch(() => own) : own;
    const isFolder = stats.isDirectory();
    entries.push([
      name,
      isFolder ? "directory" : "file",
      isFolder ? 0 : stats.size,
      isFolder ? 0 : stats.mtimeMs,
    ]);
  }
  return entries.toSorted((a, b) => a[0].localeCompare(b[0]));
};

const plain = (value: unknown) => JSON.parse(JSON.stringify(value ?? null)) as unknown;

interface Open {
  readonly kind: "watch" | "list";
  readonly path: string;
  readonly items: Array<unknown>;
  readonly scope: Scope.Closeable;
  failed: boolean;
}

const run = (seed: number, steps: number) =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      yield* recording;
      const root = `${dir}/t`;
      const at = (path: string) => `${root}/${path}`;
      const next = random(seed);
      const pick = <A>(choices: ReadonlyArray<A>) =>
        choices[Math.floor(next() * choices.length)] as A;
      yield* Effect.promise(async () => {
        for (const folder of ["a", "b"]) {
          await mkdir(at(folder), { recursive: true });
          await writeFile(at(`${folder}/x`), "xx");
        }
        await symlink(at("a"), at("link"));
      });
      const log: Array<string> = [];
      const realPush = log.push.bind(log);
      log.push = (...texts: Array<string>) =>
        realPush(...texts.map((text) => `${Date.now() % 100000} ${text}`));
      const streams: Array<Open> = [];
      const quiet = <A>(work: Promise<A>) => work.catch(() => undefined);

      const open = (kind: "watch" | "list", path: string) =>
        Effect.gen(function* () {
          const scope = yield* Scope.make();
          const items: Array<unknown> = [];
          const made: Open = { kind, path, items, failed: false, scope };
          yield* Effect.gen(function* () {
            const stream: Stream.Stream<unknown, unknown> =
              kind === "watch"
                ? yield* Actions.subscribe(FilesUiApi.actions.watch, { path: at(path) })
                : yield* Actions.subscribe(FilesUiApi.actions.list, { path: at(path) });
            yield* Effect.forkScoped(
              Stream.runForEach(stream, (item) => Effect.sync(() => void items.push(item))).pipe(
                Effect.catch(() => Effect.sync(() => void (made.failed = true))),
              ),
            );
          }).pipe(Scope.provide(scope));
          streams.push(made);
        }).pipe(Effect.orDie);

      const steps_: Record<
        string,
        () => Effect.Effect<void, never, Actions | Uses<typeof FilesUiApi.name>>
      > = {
        create: () =>
          Effect.promise(async () => {
            const folder = pick(folders);
            await quiet(mkdir(at(folder), { recursive: true }));
            const name = pick(names);
            log.push(`create ${folder}/${name}`);
            await quiet(
              writeFile(at(`${folder}/${name}`), "x".repeat(1 + Math.floor(next() * 5)), {
                flag: "wx",
              }),
            );
          }),
        edit: () =>
          Effect.promise(async () => {
            const path = `${pick(folders)}/${pick(names)}`;
            log.push(`edit ${path}`);
            if (await quiet(stat(at(path)))) await quiet(appendFile(at(path), "y"));
          }),
        equalSize: () =>
          Effect.promise(async () => {
            const path = `${pick(folders)}/${pick(names)}`;
            log.push(`replace with an equal size ${path}`);
            const old = await quiet(stat(at(path)));
            if (old === undefined || !old.isFile()) return;
            const temp = at(`${path}.tmp`);
            await quiet(writeFile(temp, "z".repeat(old.size)));
            await quiet(utimes(temp, old.atime, old.mtime));
            await quiet(rename(temp, at(path)));
          }),
        remove: () =>
          Effect.promise(async () => {
            const path = `${pick(folders)}/${pick(names)}`;
            log.push(`remove ${path}`);
            await rm(at(path), { recursive: true, force: true });
            if (next() < 0.25) await quiet(mkdir(at(path)));
          }),
        rebuild: () =>
          Effect.promise(async () => {
            const folder = pick(folders);
            log.push(`rm -r and mkdir ${folder}`);
            await rm(at(folder), { recursive: true, force: true });
            await mkdir(at(folder));
            if (next() < 0.7)
              await writeFile(at(`${folder}/x`), "r".repeat(1 + Math.floor(next() * 4)));
          }),
        swap: () =>
          Effect.promise(async () => {
            log.push("rename b over a");
            await rm(at("a"), { recursive: true, force: true });
            await quiet(rename(at("b"), at("a")));
            await quiet(mkdir(at("b")));
          }),
        retarget: () =>
          Effect.promise(async () => {
            const to = pick(["a", "b"]);
            log.push(`point link at ${to}`);
            await quiet(unlink(at("link")));
            await quiet(symlink(at(to), at("link")));
          }),
        open: () => {
          const kind = pick(["watch", "list"] as const);
          const path = pick(kind === "watch" ? watchPaths : listPaths);
          log.push(`open ${kind} ${path}`);
          return streams.length >= 8
            ? Effect.void
            : Effect.gen(function* () {
                if (
                  kind === "list" &&
                  !(yield* Effect.promise(() => quiet(stat(at(path)).then((s) => s.isDirectory()))))
                )
                  return;
                yield* open(kind, path);
              });
        },
        close: () => {
          const [gone] = streams.splice(Math.floor(next() * streams.length), 1);
          log.push(`close ${gone?.kind} ${gone?.path}`);
          return gone === undefined ? Effect.void : Scope.close(gone.scope, Exit.void);
        },
        throwOnce: () =>
          Effect.sync(() => {
            log.push("fs.watch throws once");
            seen.throwOnce = true;
          }),
      };
      const weights = [
        ...Array<string>(4).fill("create"),
        ...Array<string>(4).fill("edit"),
        ...Array<string>(2).fill("equalSize"),
        ...Array<string>(3).fill("remove"),
        ...Array<string>(3).fill("rebuild"),
        "swap",
        "retarget",
        ...Array<string>(3).fill("open"),
        "close",
        "throwOnce",
      ];

      const expected = (stream: Open) =>
        Effect.gen(function* () {
          const path = at(stream.path);
          if (stream.kind === "watch") {
            const first = yield* Effect.scoped(
              Effect.flatMap(Actions.subscribe(FilesUiApi.actions.watch, { path }), Stream.runHead),
            ).pipe(Effect.orDie);
            return plain(Option.getOrUndefined(first));
          }
          const isFolder = yield* Effect.promise(() =>
            quiet(stat(path).then((s) => s.isDirectory())),
          );
          const entries = isFolder ? yield* Effect.promise(() => listedOnDisk(path)) : [];
          return { entries, truncated: false };
        });
      const shown = (stream: Open) => {
        const last = stream.items.at(-1) as
          | {
              readonly entries: ReadonlyArray<{
                name: string;
                kind: string;
                size: number;
                mtime: number;
              }>;
              readonly truncated: boolean;
            }
          | undefined;
        if (stream.kind === "watch" || last === undefined) return plain(last);
        return {
          entries: last.entries
            .map(
              (entry) =>
                [
                  entry.name,
                  entry.kind,
                  entry.size,
                  entry.kind === "directory" ? 0 : entry.mtime,
                ] as const,
            )
            .toSorted((a, b) => a[0].localeCompare(b[0])),
          truncated: last.truncated,
        };
      };
      const mismatch = Effect.gen(function* () {
        for (const stream of streams) {
          if (stream.failed && stream.items.length === 0) continue;
          const want = yield* expected(stream);
          const got = shown(stream);
          if (!isDeepStrictEqual(plain(got), plain(want)))
            return `${stream.kind} ${stream.path}\n  last item ${JSON.stringify(got)}\n  disk      ${JSON.stringify(want)}`;
        }
        return undefined;
      });
      const settle = Effect.gen(function* () {
        const until = Date.now() + 15_000;
        for (;;) {
          const wrong = yield* mismatch;
          if (wrong === undefined) return;
          if (Date.now() > until)
            return yield* Effect.die(
              new Error(`seed ${seed} did not settle: ${wrong}\n${log.join("\n")}`),
            );
          yield* Effect.sleep("100 millis");
        }
      });

      for (let count = 0; count < 3; count++) {
        const kind = pick(["watch", "list"] as const);
        const path = pick(["a", "b"]);
        log.push(`open ${kind} ${path}`);
        yield* open(kind, path);
      }
      for (let step = 1; step <= steps; step++) {
        yield* steps_[pick(weights)]?.() ?? Effect.void;
        yield* Effect.sleep(`${Math.floor(next() * 300)} millis`);
        if (step % 5 === 0) yield* settle;
      }
      yield* settle;
      for (const stream of streams) yield* Scope.close(stream.scope, Exit.void);
      yield* Effect.sleep("500 millis");
      expect(
        [...seen.live].length,
        `seed ${seed} left watchers open after every stream ended`,
      ).toBe(0);
    }),
  );

for (const seed of seedsFrom(process.env.FILES_UI_FUZZ_SEEDS ?? "15,26,217"))
  it.live(
    `keeps every open stream equal to the disk through random changes, seed ${seed}`,
    () => run(seed, Number(process.env.FILES_UI_FUZZ_STEPS ?? 20)),
    120_000,
  );
