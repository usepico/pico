import { describe, expect, it } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { row } from "../test/first-party.ts";
import { runtimeOf, sharedRelease } from "../test/release.ts";
import { entries, exists, fileText, spawned, tempDir, writeFile } from "../test/runtime-process.ts";
import { bare, manifest, withPageHalf, written } from "../test/user-plugins.ts";

const shared = sharedRelease();

const perStart = 6;

const started = (root: string) =>
  spawned({ runtime: runtimeOf(shared()), args: ["--home", `${root}/home`, "daemon"], root });

const isRunning = (pid: string) =>
  Bun.spawnSync(["ps", "-o", "pid=", "-p", pid]).stdout.toString().trim() !== "";

// Copies pico's own UI plugin into the home's user/plugins/ as a plugin of the user's, @me/<name>.
const copied = (home: string, name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const from = `${shared()}/plugins/${name}`;
    const to = `${home}/user/plugins/${name}`;
    yield* fs.makeDirectory(to, { recursive: true });
    yield* fs.symlink(`${from}/node_modules`, `${to}/node_modules`);
    const source = yield* fs.readDirectory(`${from}/src`, { recursive: true });
    for (const path of ["package.json", ...source.map((file) => `src/${file}`)]) {
      if (!/\.(?:tsx?|css|json|md)$/u.test(path)) continue;
      const text = yield* fs.readFileString(`${from}/${path}`);
      // The embed type's id is a constant of pico/images, so the copy gets its own id as a literal.
      const mine = text
        .replaceAll(`@usepico/${name}`, `@me/${name}`)
        .replace(/import \{ imageEmbedType \} from "@usepico\/images\/api";\n/u, "")
        .replace(/, imageEmbedType \}/u, " }")
        .replaceAll("imageEmbedType", `"pico/${name}/image"`);
      yield* writeFile(`${to}/${path}`, mine.replaceAll(`pico/${name}`, `me/${name}`));
    }
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

describe("the page a start builds", () => {
  it.live(
    "takes the source of each of pico's own UI plugins as a user's too",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const names = (yield* entries(`${shared()}/plugins`)).filter((name) =>
          name.endsWith("-ui"),
        );
        // A start type checks every user plugin within 20 s together, which 22 copies do not meet on a
        // runner with 4 cores, so each start gets a few.
        for (let at = 0; at < names.length; at += perStart) {
          const batch = names.slice(at, at + perStart);
          const dir = `${root}/start-${at}`;
          for (const name of batch) yield* copied(`${dir}/home`, name);
          const daemon = yield* started(dir);
          yield* daemon.ready;
          const mine = daemon
            .stdout()
            .split("\n")
            .filter((line) => line.startsWith("@me/"));
          expect(mine).toEqual(batch.map((name) => row(`@me/${name}`, `me/${name}`, "on")));
        }
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "leaves no build running when the daemon is killed during it, and the next start is ready with no unfinished page",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const held = {
          ...bare("held"),
          "package.json": manifest("@me/held", withPageHalf("./src/ui.ts")),
          "src/ui.ts": "export default 1;\n",
        };
        yield* written(`${root}/home`, { held });
        // The build runs the shell of its release, which waits for as long as the file hold is there.
        yield* writeFile(`${root}/hold`, "");
        const shell = `${shared()}/plugins/ui/desktop/src/shell.ts`;
        yield* writeFile(
          shell,
          `${yield* fileText(shell)}
if (await Bun.file("${root}/hold").exists()) await Bun.write("${root}/pid", String(process.pid));
while (await Bun.file("${root}/hold").exists()) await Bun.sleep(10);
`,
        );
        const killed = yield* started(root);
        while (!(yield* exists(`${root}/pid`))) yield* Effect.sleep("20 millis");
        const pid = yield* fileText(`${root}/pid`);
        expect(isRunning(pid)).toBe(true);
        yield* killed.signal("SIGKILL");
        yield* killed.exited;
        const end = (yield* Clock.currentTimeMillis) + 5000;
        while (isRunning(pid) && (yield* Clock.currentTimeMillis) < end)
          yield* Effect.sleep("20 millis");
        expect(isRunning(pid)).toBe(false);
        expect(yield* entries(`${root}/home/page`)).toEqual([
          expect.stringMatching(/^\.next-\d+$/u),
        ]);
        yield* Effect.flatMap(FileSystem.FileSystem, (fs) => fs.remove(`${root}/hold`)).pipe(
          Effect.provide(BunFileSystem.layer),
          Effect.orDie,
        );
        const next = yield* started(root);
        yield* next.ready;
        const pages = (yield* entries(`${root}/home/page`)).filter(
          (name) => name !== "current.json",
        );
        expect(pages).toEqual([expect.stringMatching(/^[0-9a-f]{12}$/u)]);
      }).pipe(Effect.scoped),
    120_000,
  );
});
