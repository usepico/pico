import * as Effect from "effect/Effect";

// Every path under the directory with its size and modification time.
export const treeOf = (dir: string) =>
  Effect.promise(async () => {
    const paths = [...new Bun.Glob("**/*").scanSync({ cwd: dir, dot: true, onlyFiles: false })];
    return Promise.all(
      paths.toSorted().map(async (path) => {
        const stat = await Bun.file(`${dir}/${path}`).stat();
        return [path, stat.size, stat.mtimeMs] as const;
      }),
    );
  });
