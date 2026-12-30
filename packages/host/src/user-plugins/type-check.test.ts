import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schedule from "effect/Schedule";
import * as TestClock from "effect/testing/TestClock";
import {
  chosenOff,
  exists,
  off,
  on,
  readFile,
  tempHome,
  writeFile,
  writeToml,
} from "../../test/host.ts";
import { link, manifest, named, plugin, rowsOf } from "../../test/user-plugins.ts";

const wrong = 'const n: number = "5";\nexport const same = n;\n';
const wrongAt = (file: string) =>
  `${file}:1:7: Type 'string' is not assignable to type 'number'. (TS2322)`;

const importing = (module: string, name: string) =>
  `import { same } from "${module}";\n${named(name)}export { same };\n`;

const imported = (home: string, folder: string) =>
  exists(`${home}/user/plugins/${folder}/imported`);

describe("the type check of a user's plugin", () => {
  it.effect(
    "turns off the plugin alone, before its code runs, with the first error of a file its exports reach, and leaves no file in the home's cache/",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* plugin(home, "main", { "index.ts": `\n${wrong}` });
        yield* plugin(home, "deep", {
          "index.ts": importing("./src/deep.ts", "me/deep"),
          "src/deep.ts": wrong,
        });
        yield* plugin(home, "both", {
          "package.json": manifest("@me/both", { ".": "./index.ts", "./ui": "./ui.ts" }),
          "ui.ts": wrong,
        });
        yield* plugin(home, "good", { "unreached.test.ts": wrong });
        expect(yield* rowsOf(home)).toStrictEqual([
          ["@me/both", off(wrongAt("ui.ts"))],
          ["@me/deep", off(wrongAt("src/deep.ts"))],
          ["@me/good", on],
          [
            "@me/main",
            off("index.ts:2:7: Type 'string' is not assignable to type 'number'. (TS2322)"),
          ],
        ]);
        expect(yield* imported(home, "deep")).toBe(false);
        expect(yield* imported(home, "good")).toBe(true);
        expect(yield* exists(`${home}/cache/type-check`)).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "counts an error in code the plugin imports by a relative path or that its linked folder holds, and none in an npm package or in pico's own code",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const elsewhere = yield* tempHome;
        yield* writeFile(`${home}/user/plugins/shared/same.ts`, wrong);
        yield* plugin(home, "sharing", {
          "index.ts": importing("../shared/same.ts", "me/sharing"),
        });
        yield* writeFile(`${elsewhere}/code/package.json`, manifest("@me/linked"));
        yield* writeFile(`${elsewhere}/code/index.ts`, wrong);
        yield* link(`${elsewhere}/code`, `${home}/user/plugins/linked`);
        yield* plugin(home, "typed", {
          "index.ts": importing("dep", "me/typed"),
          "node_modules/dep/package.json": '{"name": "dep", "main": "index.ts"}',
          "node_modules/dep/index.ts": wrong,
        });
        const shared = `${home}/user/plugins/shared`;
        yield* writeFile(`${shared}/lent.ts`, 'export { same } from "lent";\n');
        yield* writeFile(`${shared}/node_modules/lent/package.json`, '{"main": "index.ts"}');
        yield* writeFile(`${shared}/node_modules/lent/index.ts`, wrong);
        yield* plugin(home, "borrowing", {
          "index.ts": importing("../shared/lent.ts", "me/borrowing"),
        });
        yield* plugin(home, "using", {
          "index.ts": `import type { wrong } from "@usepico/wrong";\n${named("me/using")}export type { wrong };\n`,
        });
        expect(yield* rowsOf(home)).toStrictEqual([
          ["@me/borrowing", on],
          ["@me/linked", off(wrongAt("index.ts"))],
          ["@me/sharing", off(wrongAt("../shared/same.ts"))],
          ["@me/typed", on],
          ["@me/using", on],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "counts no error in a package that npm linked for the plugin, in its folder or in the workspace above it, and still each error of the plugin, linked there too",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const elsewhere = yield* tempHome;
        const packages = ["dep", "@acme/dep"];
        for (const name of packages) {
          yield* writeFile(
            `${elsewhere}/${name}/package.json`,
            `{"name": "${name}", "main": "index.ts"}`,
          );
          yield* writeFile(`${elsewhere}/${name}/index.ts`, wrong);
        }
        const using = (name: string) =>
          `export { same } from "dep";\nexport { same as other } from "@acme/dep";\n${named(name)}`;
        yield* plugin(home, "linking", { "index.ts": using("me/linking") });
        for (const name of packages)
          yield* link(`${elsewhere}/${name}`, `${home}/user/plugins/linking/node_modules/${name}`);
        for (const [folder, text] of [
          ["fits", using("me/fits")],
          ["wrong", `${wrong}${using("me/wrong")}`],
        ] as const) {
          yield* writeFile(`${elsewhere}/${folder}/package.json`, manifest(`@me/${folder}`));
          yield* writeFile(`${elsewhere}/${folder}/index.ts`, text);
          yield* link(`${elsewhere}/${folder}`, `${home}/user/plugins/${folder}`);
          yield* link(`../../${folder}`, `${elsewhere}/node_modules/@me/${folder}`);
        }
        yield* link("../dep", `${elsewhere}/node_modules/dep`);
        yield* link("../../@acme/dep", `${elsewhere}/node_modules/@acme/dep`);
        expect(yield* rowsOf(home)).toStrictEqual([
          ["@me/fits", on],
          ["@me/linking", on],
          ["@me/wrong", off(wrongAt("index.ts"))],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "names a file from the plugin's folder when pico starts from a link to that folder",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const elsewhere = yield* tempHome;
        yield* writeFile(`${elsewhere}/code/package.json`, manifest("@me/linked"));
        yield* writeFile(`${elsewhere}/code/index.ts`, wrong);
        const folder = `${home}/user/plugins/linked`;
        yield* link(`${elsewhere}/code`, folder);
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const { PWD } = process.env;
            process.env.PWD = folder;
            return PWD;
          }),
          (before) =>
            Effect.sync(() => {
              process.env.PWD = before;
            }),
        );
        expect(yield* rowsOf(home)).toStrictEqual([["@me/linked", off(wrongAt("index.ts"))]]);
      }).pipe(Effect.scoped),
  );

  it.effect("says how to install an npm package that is missing, and only that", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const missing = (module: string) => ({ "index.ts": `import "${module}";\nexport {};\n` });
      yield* plugin(home, "plain", { "index.ts": importing("left-pad", "me/plain") });
      yield* plugin(home, "scoped", { "index.ts": importing("@acme/pad/left", "me/scoped") });
      yield* plugin(home, "effects", missing("left-pad/register"));
      yield* plugin(home, "file", missing("./gone.ts"));
      yield* plugin(home, "listed", {
        "package.json": manifest("@me/listed").replace(
          /\}$/u,
          ', "dependencies": { "left-pad": "1.0.0" } }',
        ),
        "index.ts": importing("left-pad", "me/listed"),
      });
      const cannotFind = (module: string) =>
        `index.ts:1:22: Cannot find module '${module}' or its corresponding type declarations. (TS2307)`;
      expect(yield* rowsOf(home)).toStrictEqual([
        [
          "@me/effects",
          off(
            expect.stringMatching(
              /^index\.ts:1:8: Cannot find module .*'left-pad\/register'.* \(TS\d+\); run `npm install left-pad` in user\/plugins\/effects$/u,
            ),
          ),
        ],
        ["@me/file", off(expect.stringMatching(/^index\.ts:1:8: .*'\.\/gone\.ts'.* \(TS\d+\)$/u))],
        ["@me/listed", off(`${cannotFind("left-pad")}; run \`pico plugins install\``)],
        [
          "@me/plain",
          off(`${cannotFind("left-pad")}; run \`npm install left-pad\` in user/plugins/plain`),
        ],
        [
          "@me/scoped",
          off(
            `${cannotFind("@acme/pad/left")}; run \`npm install @acme/pad\` in user/plugins/scoped`,
          ),
        ],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("does not start for a plugin pico.toml turns off, whose code does not run either", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      yield* plugin(home, "asleep");
      yield* writeToml(home, '[plugins."@me/asleep"]\nenabled = false\n');
      const tsc = `echo started >> "${home}/started"`;
      expect(yield* rowsOf(home, {}, tsc)).toStrictEqual([
        ["@me/asleep", chosenOff("disabled in pico.toml")],
      ]);
      expect(yield* imported(home, "asleep")).toBe(false);
      expect(yield* exists(`${home}/started`)).toBe(false);
      yield* writeToml(home, "");
      expect(yield* rowsOf(home, {}, tsc)).toStrictEqual([["@me/asleep", on]]);
      expect(yield* readFile(`${home}/started`)).toBe("started\n");
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    {
      how: "fails",
      tsc: "echo 'panic: out of memory' >&2; exit 2",
      why: "failed: panic: out of memory",
    },
    { how: "says nothing", tsc: "exit 3", why: "failed: tsc exited with code 3" },
    { how: "is killed", tsc: "kill -TERM $$", why: "was killed by SIGTERM" },
  ])("turns the plugin off, saying so, when tsc $how", ({ tsc, why }) =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      yield* plugin(home, "unlucky");
      expect(yield* rowsOf(home, {}, tsc)).toStrictEqual([
        ["@me/unlucky", off(`its type check ${why}`)],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "has 20 seconds together with every other one: six that hang turn their plugins off at once, no tsc goes on, and the start does",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const folders = ["a", "b", "c", "d", "e", "f"];
        yield* Effect.forEach(folders, (folder) => plugin(home, folder));
        const started = `${home}/started`;
        const rows = yield* Effect.forkChild(
          rowsOf(home, {}, `echo $$ >> "${started}"; sleep 600 & wait`),
        );
        const pids = Effect.map(
          Effect.orElseSucceed(readFile(started), () => ""),
          (text) => text.split("\n").filter((line) => line !== ""),
        );
        while ((yield* pids).length < 4) yield* TestClock.withLive(Effect.sleep("10 millis"));
        yield* TestClock.adjust("20 seconds");
        expect(yield* Fiber.join(rows)).toStrictEqual(
          folders.map((folder) => [
            `@me/${folder}`,
            off("its type check did not finish within 20s"),
          ]),
        );
        const leaders = yield* pids;
        const running = Effect.sync(() =>
          leaders
            .map((pid) => Bun.spawnSync(["ps", "-o", "command=", "-g", pid]).stdout.toString())
            .join(""),
        );
        const left = yield* running.pipe(
          Effect.repeat({
            schedule: Schedule.spaced("20 millis"),
            until: (listed) => !listed.includes("sleep 600"),
          }),
          Effect.timeoutOrElse({
            duration: "5 seconds",
            orElse: () =>
              Effect.flatMap(running, (listed) =>
                Effect.die(`still running 5 seconds after the cut-off: ${JSON.stringify(listed)}`),
              ),
          }),
          TestClock.withLive,
        );
        expect(left).not.toContain("sleep 600");
      }).pipe(Effect.scoped),
    20_000,
  );
});
