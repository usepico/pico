import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

const onDisk = <A, E>(use: (fs: FileSystem.FileSystem) => Effect.Effect<A, E>) =>
  FileSystem.FileSystem.use(use).pipe(Effect.provide(BunFileSystem.layer));

export const textAt = (path: string) => onDisk((fs) => fs.readFileString(path));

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

export const interloper = () => {
  let armed: { readonly file: string; readonly text: string } | undefined;
  const layer = Layer.effect(
    FileSystem.FileSystem,
    Effect.map(FileSystem.FileSystem, (real) =>
      FileSystem.make({
        ...real,
        readFile: (path) =>
          Effect.tap(real.readFile(path), () => {
            const next = armed;
            if (next === undefined || next.file !== path) return Effect.void;
            armed = undefined;
            return real.writeFileString(path, next.text);
          }),
      }),
    ),
  ).pipe(Layer.provide(BunFileSystem.layer));
  const afterNextRead = (file: string, text: string) =>
    Effect.sync(() => {
      armed = { file, text };
    });
  return { layer, afterNextRead };
};
