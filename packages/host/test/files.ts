import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as PlatformError from "effect/PlatformError";

const onDisk = <A, E>(use: (fs: FileSystem.FileSystem) => Effect.Effect<A, E>) =>
  FileSystem.FileSystem.use(use).pipe(Effect.provide(BunFileSystem.layer));

export const textAt = (path: string) => onDisk((fs) => fs.readFileString(path));

export const bytesAt = (path: string) => onDisk((fs) => fs.readFile(path));

export const writeBytesAt = (path: string, bytes: Uint8Array) =>
  onDisk((fs) => fs.writeFile(path, bytes));

export const writeAt = (path: string, text: string) =>
  onDisk((fs) => fs.writeFileString(path, text));

export const modeAt = (path: string) =>
  onDisk((fs) => Effect.map(fs.stat(path), ({ mode }) => mode & 0o777));

export const kindAt = (path: string) =>
  onDisk((fs) => Effect.map(fs.lstat(path), ({ type }) => type));

export const namesIn = (dir: string) =>
  onDisk((fs) => Effect.map(fs.readDirectory(dir), (names) => names.toSorted()));

export const chmodAt = (path: string, mode: number) => onDisk((fs) => fs.chmod(path, mode));

export const linkAt = (target: string, path: string) => onDisk((fs) => fs.symlink(target, path));

export const dirAt = (path: string) => onDisk((fs) => fs.makeDirectory(path, { recursive: true }));

export const removeAt = (path: string) => onDisk((fs) => fs.remove(path));

type Created = (path: string) => Effect.Effect<void, PlatformError.PlatformError>;

export const interloper = () => {
  let armed: { readonly file: string; readonly text: string | Uint8Array } | undefined;
  let resolving: { readonly file: string; readonly text: string } | undefined;
  let missing: { readonly file: string; readonly run: Created } | undefined;
  let renaming: Created | undefined;
  let creating:
    | {
        readonly dirs: ReadonlyArray<string>;
        readonly before: boolean;
        readonly run: Created;
      }
    | undefined;
  const nextCreate = (path: string, flag: string | undefined) => {
    const next = creating;
    if (
      next === undefined ||
      !flag?.startsWith("w") ||
      !next.dirs.some((dir) => path.startsWith(`${dir}/`))
    )
      return undefined;
    creating = undefined;
    return next;
  };
  const layer = Layer.effect(
    FileSystem.FileSystem,
    Effect.map(FileSystem.FileSystem, (real) =>
      FileSystem.make({
        ...real,
        readFile: (path) =>
          real.readFile(path).pipe(
            Effect.tap(() => {
              const next = armed;
              if (next === undefined || next.file !== path) return Effect.void;
              armed = undefined;
              return typeof next.text === "string"
                ? real.writeFileString(path, next.text)
                : real.writeFile(path, next.text);
            }),
            Effect.tapError((error) => {
              const next = missing;
              if (next === undefined || next.file !== path || error.reason._tag !== "NotFound")
                return Effect.void;
              missing = undefined;
              return next.run(path);
            }),
          ),
        realPath: (path) =>
          Effect.tap(real.realPath(path), () => {
            const next = resolving;
            if (next === undefined || next.file !== path) return Effect.void;
            resolving = undefined;
            return real.writeFileString(path, next.text);
          }),
        rename: (from, to) =>
          Effect.tap(real.rename(from, to), () => {
            const next = renaming;
            if (next === undefined) return Effect.void;
            renaming = undefined;
            return next(to);
          }),
        open: (path, options) => {
          const next = nextCreate(path, options?.flag);
          if (next === undefined) return real.open(path, options);
          return next.before
            ? Effect.andThen(next.run(path), real.open(path, options))
            : Effect.tap(real.open(path, options), () => next.run(path));
        },
      }),
    ),
  ).pipe(Layer.provide(BunFileSystem.layer));
  const afterNextRead = (file: string, text: string | Uint8Array) =>
    Effect.sync(() => {
      armed = { file, text };
    });
  const afterNextResolve = (file: string, text: string) =>
    Effect.sync(() => {
      resolving = { file, text };
    });
  const afterNextMiss = (file: string, run: Created) =>
    Effect.sync(() => {
      missing = { file, run };
    });
  const afterNextRename = (run: Created) =>
    Effect.sync(() => {
      renaming = run;
    });
  const nextCreateIn = (dir: string, before: boolean, run: Created) =>
    Effect.map(
      onDisk((fs) => fs.realPath(dir)),
      (real) => {
        creating = { dirs: [dir, real], before, run };
      },
    );
  const beforeNextCreateIn = (dir: string, run: Created) => nextCreateIn(dir, true, run);
  const afterNextCreateIn = (dir: string, run: Created) => nextCreateIn(dir, false, run);
  return {
    layer,
    afterNextRead,
    afterNextMiss,
    afterNextResolve,
    afterNextRename,
    beforeNextCreateIn,
    afterNextCreateIn,
  };
};
