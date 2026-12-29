import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

const script = new URL("../test/own-process.ts", import.meta.url).pathname;

const Printed = Schema.Struct({
  read: Schema.Struct({ path: Schema.String, text: Schema.String }),
  before: Schema.Record(Schema.String, Schema.String),
  after: Schema.Record(Schema.String, Schema.String),
});

// Every path under the directory with its size and modification time.
const treeOf = (dir: string) =>
  Effect.promise(async () => {
    const paths = [...new Bun.Glob("**/*").scanSync({ cwd: dir, dot: true, onlyFiles: false })];
    return Promise.all(
      paths.toSorted().map(async (path) => {
        const stat = await Bun.file(`${dir}/${path}`).stat();
        return [path, stat.size, stat.mtimeMs] as const;
      }),
    );
  });

// The variables that steer where pi-natives keeps its addons; the child gets only its own.
const steering = ["PI_NATIVES_DIR", "XDG_DATA_HOME"];

describe("pico/files-tools in a process of its own", () => {
  it.live(
    "reads a file with pi-natives deleting nothing under HOME, its XDG directory or the PI_NATIVES_DIR it inherits, as pico/pi-providers sets while it loads pi, and leaves its environment as it was",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const home = yield* fs.makeTempDirectoryScoped();
        const cwd = yield* fs.makeTempDirectoryScoped();
        const data = yield* fs.makeTempDirectoryScoped();
        // pi-natives deletes the older versions that no process holds and nothing touched for ten
        // minutes in its natives directory: PI_NATIVES_DIR, else omp's under XDG_DATA_HOME or HOME.
        const hourAgo = (yield* Clock.currentTimeMillis) / 1000 - 60 * 60;
        for (const natives of ["foreign", ".local/share/omp/natives", ".omp/natives"]) {
          const old = `${home}/${natives}/1.0.0`;
          yield* fs.makeDirectory(old, { recursive: true });
          yield* fs.writeFileString(`${old}/pi_natives.node`, "old addon\n");
          yield* fs.utimes(old, hourAgo, hourAgo);
        }
        yield* fs.writeFileString(`${cwd}/notes.txt`, "first line\n");
        const homeBefore = yield* treeOf(home);
        const child = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.spawn([process.execPath, script], {
              cwd,
              stdout: "pipe",
              stderr: "pipe",
              env: {
                ...Object.fromEntries(
                  Object.entries(Bun.env).filter(([name]) => !steering.includes(name)),
                ),
                HOME: home,
                XDG_DATA_HOME: `${home}/.local/share`,
                PI_NATIVES_DIR: `${home}/foreign`,
                BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
                PICO_TEST_DATA_DIR: data,
                PICO_TEST_FILE: `${cwd}/notes.txt`,
              },
            }),
          ),
          (child) =>
            Effect.promise(() => {
              child.kill("SIGKILL");
              return child.exited;
            }),
        );
        const [out, err, code] = yield* Effect.promise(() =>
          Promise.all([
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
            child.exited,
          ]),
        );
        expect({ code, err }).toMatchObject({ code: 0 });
        const printed = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Printed))(
          out.trim().split("\n").at(-1),
        );
        expect(printed.read.text).toMatch(/\n1:first line$/u);
        expect(printed.after).toEqual(printed.before);
        expect(printed.after.PI_NATIVES_DIR).toBe(`${home}/foreign`);
        expect(yield* treeOf(home)).toEqual(homeBefore);
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    60_000,
  );
});
