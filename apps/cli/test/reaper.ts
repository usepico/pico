import * as Effect from "effect/Effect";

const reap = `${import.meta.dirname}/../../daemon/test/reap.sh`;

// reap.sh's watcher leaves this process's tree, so a harness that kills the tree leaves it to kill
// what this process still owns once its end of the lifeline closes, however this process exits.
let lifeline: Bun.FileSink | undefined;

const told = (line: string) =>
  Effect.promise(async () => {
    if (lifeline === undefined) {
      const watcher = Bun.spawn(
        ["/bin/sh", "-c", '/bin/sh "$0" watch <&3 3<&- >/dev/null 2>&1 &', reap],
        { stdio: ["ignore", "ignore", "ignore", "pipe"], detached: true },
      );
      lifeline = Bun.file(watcher.stdio[3] ?? -1).writer();
    }
    await lifeline.write(`${line}\n`);
    await lifeline.flush();
  });

const killed = (groups: ReadonlyArray<number>) =>
  Effect.promise(
    () => Bun.spawn(["/bin/sh", reap, "kill", ...groups.map(String)], { stdout: "ignore" }).exited,
  );

// Owns the process group the child leads: releasing it kills the group and every process descended
// from it, then waits for the child, and the watcher kills them when this process dies first.
export const ownedGroup = <S extends { readonly pid: number; readonly exited: Promise<number> }>(
  start: Effect.Effect<S>,
) =>
  Effect.acquireRelease(
    Effect.tap(start, ({ pid }) => told(`+${pid}`)),
    ({ pid, exited }) =>
      killed([pid]).pipe(
        Effect.andThen(told(`-${pid}`)),
        Effect.andThen(Effect.promise(() => exited)),
      ),
  );

// Owns the process groups whose ids are the file names in the directory, as each is written.
export const ownedGroupsIn = (dir: string) =>
  Effect.acquireRelease(told(`+@${dir}`), () =>
    Effect.promise(() => Array.fromAsync(new Bun.Glob("*").scan(dir))).pipe(
      Effect.flatMap((names) => killed(names.map(Number))),
      Effect.andThen(told(`-@${dir}`)),
    ),
  );
