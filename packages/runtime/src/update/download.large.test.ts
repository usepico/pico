import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { built, homeWith } from "../../test/lifecycle-process.ts";
import {
  entries,
  exists,
  fileText,
  removed,
  spawned,
  writeFile,
} from "../../test/runtime-process.ts";
import { publish, serving, writeStage } from "../../test/update-release.ts";

const lines = (text: string) => text.split("\n").filter((line) => line !== "");

// Bytes that gzip cannot shrink, so that the bytes a download fetched show which files it fetched.
const noise = (length: number) =>
  Array.from({ length }, (_, at) => ((at * 2654435761) % 4294967296).toString(36)).join("");

describe("usepico update", () => {
  const main = `${import.meta.dirname}/../main.ts`;
  const version = "2027.102.1";
  const sameFile = noise(40_000);
  const runtime = (name: string) =>
    `#!/bin/sh\nshift 4\nfor arg; do [ "$arg" = version ] && echo ${name} && exit 0; done\nexec "${process.execPath}" "${main}" "$@"\n`;
  const newFiles = (extra: Readonly<Record<string, string>> = {}) => ({
    "bin/usepico": "new usepico\n",
    "bin/pico-launcher": "new launcher\n",
    "release/pico-runtime": runtime(version),
    "release/release.json": JSON.stringify({ version }),
    "release/plugins/acme/package.json": JSON.stringify({
      name: "@acme/acme",
      exports: { ".": "./index.ts" },
    }),
    "release/lib/same.js": sameFile,
    "release/lib/added.js": "added\n",
    "app/pico.app/Contents/Info.plist": "<plist new/>\n",
    ...extra,
  });
  const pointer = "/update/version.json";
  const blob = `/${version}/pico-${version}-darwin-arm64.blob`;
  const index = `/${version}/pico-${version}-darwin-arm64.index.json.gz`;

  // A home that has the old bin/ and app/ as `installed` says, and a server that publishes `version`.
  const world = (installed: Readonly<Record<string, string>> = newFiles()) =>
    Effect.gen(function* () {
      const home = yield* homeWith(built);
      const { root } = home;
      for (const [path, text] of Object.entries({ ...installed, "release/release.json": "{}" }))
        yield* writeFile(
          path.startsWith("release/")
            ? `${home.home}/versions/dev/${path.slice(8)}`
            : `${home.home}/${path}`,
          text,
        );
      writeStage(`${root}/stage`, newFiles());
      const published = publish(`${root}/dist`, version, `${root}/stage`);
      const served = yield* serving(`${root}/dist`);
      const env = { PICO_UPDATE_URL: served.url };
      const update = (...args: ReadonlyArray<string>) => home.run(["update", ...args], env);
      return { ...home, published, served, update, cached: `${home.home}/cache/update` };
    });

  it.live(
    "downloads the index and the changed files only, names the folder after the version last, leaves pico as it was, and a second download asks for the pointer only",
    () =>
      Effect.gen(function* () {
        const w = yield* world(
          newFiles({ "release/lib/added.js": "", "release/release.json": "{}" }),
        );
        expect((yield* w.run(["start"])).code).toBe(0);
        const before = w.status();

        const first = yield* w.update("--download");
        expect(first.stderr).toBe("");
        expect(first.code).toBe(0);
        expect(lines(first.stdout)).toContain("bin is unchanged");
        expect(lines(first.stdout)).toContain("app is unchanged");
        expect(lines(first.stdout).at(-1)).toBe(
          `run \`usepico update\` to restart pico onto ${version}`,
        );
        expect(w.status()).toEqual(before);
        expect(yield* entries(w.cached)).toEqual([version]);
        expect(yield* entries(`${w.cached}/${version}`)).toEqual(["index.json.gz", "release"]);
        expect(yield* entries(`${w.home}/versions`)).toEqual(["dev"]);
        expect(w.published.blobBytes).toBeGreaterThan(sameFile.length / 2);
        expect(w.served.bodyBytes() - w.published.indexBytes).toBeLessThan(sameFile.length / 4);
        const asked = w.served.requests.length;

        const second = yield* w.update("--download");
        expect(second.code).toBe(0);
        expect(lines(second.stdout)[0]).toBe(`pico ${version} is already downloaded`);
        expect(w.served.requests.slice(asked).map(({ path }) => path)).toEqual([pointer]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "keeps a part that finished when a later one fails, and the next run fetches only what is left",
    () =>
      Effect.gen(function* () {
        const w = yield* world(newFiles({ "bin/usepico": "old usepico\n" }));
        w.served.faults.set(blob, { kind: "cut", skip: 1, once: true });
        const failed = yield* w.update("--download");
        expect(failed.code).toBe(1);
        expect(failed.stderr).toContain("check the network and run `usepico update` again");
        expect(yield* entries(`${w.cached}/${version}.partial`)).toEqual(["bin", "index.json.gz"]);
        const asked = w.served.requests.length;

        const done = yield* w.update("--download");
        expect(done.code, done.stderr).toBe(0);
        expect(lines(done.stdout)).toContain("bin was downloaded before");
        expect(w.served.requests.slice(asked).map(({ path }) => path)).toEqual([pointer, blob]);
        expect(yield* entries(`${w.cached}/${version}`)).toEqual([
          "bin",
          "index.json.gz",
          "release",
        ]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "refuses a changed byte, a server that ignores ranges, a missing index and a missing pointer, each with what to do, keeps pico as it was, and succeeds once the fault is gone",
    () =>
      Effect.gen(function* () {
        const w = yield* world();
        expect((yield* w.run(["start"])).code).toBe(0);
        const before = w.status();
        const fails = (text: string) =>
          Effect.gen(function* () {
            const run = yield* w.update("--download");
            expect(run.code).toBe(1);
            expect(run.stderr).toContain(text);
            expect(yield* exists(`${w.cached}/${version}`)).toBe(false);
            expect(w.status()).toEqual(before);
          });

        w.served.faults.set(blob, { kind: "flip" });
        yield* fails("run `usepico update` again");
        w.served.faults.set(blob, { kind: "ignore-range" });
        yield* fails("not 206, so the server does not serve ranges");
        w.served.faults.set(blob, { kind: "wrong-range" });
        yield* fails("answered with bytes");
        yield* removed(`${w.cached}/${version}.partial`, true);
        w.served.faults.set(index, { kind: "404" });
        yield* fails(`the index of ${version} is not published`);
        w.served.faults.set(pointer, { kind: "404" });
        yield* fails("the update pointer is not published");

        w.served.faults.clear();
        expect((yield* w.update("--download")).code).toBe(0);
        expect(yield* exists(`${w.cached}/${version}`)).toBe(true);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "removes the download of another version when it begins, and what an earlier update moved aside once its version is the new one",
    () =>
      Effect.gen(function* () {
        const w = yield* world();
        const other = `${w.cached}/2027.101.5`;
        yield* writeFile(`${other}/index.json.gz`, "x");
        yield* writeFile(`${other}.partial/index.json.gz`, "x");
        yield* writeFile(`${w.cached}/old/bin/usepico`, "kept");
        expect((yield* w.update("--download")).code).toBe(0);
        expect(yield* entries(w.cached)).toEqual([version]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "updates to the pointer's version with both programs replaced, finishes a download without fetching again, and says so when pico is already there",
    () =>
      Effect.gen(function* () {
        const w = yield* world(newFiles({ "bin/usepico": "old usepico\n" }));
        expect((yield* w.run(["start"])).code).toBe(0);
        expect((yield* w.update("--download")).code).toBe(0);
        const asked = w.served.requests.length;

        const updated = yield* w.update();
        expect(updated.stderr).toBe("");
        expect(updated.code).toBe(0);
        expect(lines(updated.stdout).at(-1)).toBe(`pico updated to ${version} (from dev)`);
        expect(w.status().running).toBe(version);
        expect(w.served.requests.slice(asked).map(({ path }) => path)).toEqual([pointer]);
        expect(yield* fileText(`${w.home}/bin/usepico`)).toBe("new usepico\n");
        expect(yield* entries(w.cached)).toEqual([]);

        const again = yield* w.update();
        expect(lines(again.stdout).at(-1)).toBe(`pico is already at ${version}`);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "with pico stopped, updates nothing it starts, and the next start runs the new version",
    () =>
      Effect.gen(function* () {
        const w = yield* world();
        const updated = yield* w.update();
        expect(updated.code, updated.stderr).toBe(0);
        expect(lines(updated.stdout).at(-1)).toContain(
          `the next \`usepico start\` runs ${version}`,
        );
        expect(w.status().launcher).toBeNull();
        expect((yield* w.run(["start"])).code).toBe(0);
        expect(w.status().running).toBe(version);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "two updates of one home at once end in one intact new version",
    () =>
      Effect.gen(function* () {
        const w = yield* world();
        const [one, two] = yield* Effect.all([w.update(), w.update()], { concurrency: 2 });
        expect([one.code, two.code], `${one.stderr}${two.stderr}`).toEqual([0, 0]);
        expect(w.status().staged?.version).toBe(version);
        expect(yield* entries(`${w.home}/versions`)).toEqual([version, "dev"]);
        expect(yield* entries(w.cached)).toEqual([]);
      }).pipe(Effect.scoped),
    120_000,
  );

  // The window is a program started from <home>/app/pico.app/Contents/, which is how the update finds it open.
  const windowProgram = "#!/bin/sh\nexec sleep 300\n";
  const appFiles = (o: Readonly<Record<string, string>>) => ({
    "app/pico.app/Contents/MacOS/pico": windowProgram,
    "app/pico.app/Contents/Resources/app/main.js": "loader\n",
    "app/pico.app/Contents/Resources/app/window/main.js": "window 1\n",
    ...o,
  });
  const appCases = [
    { name: "equals the installed one", installed: {}, open: "left alone" },
    {
      name: "differs only in the window's code",
      installed: { "app/pico.app/Contents/Resources/app/window/main.js": "window 0\n" },
      open: "left alone",
    },
    {
      name: "differs in the loader",
      installed: { "app/pico.app/Contents/Resources/app/main.js": "old loader\n" },
      open: "refused",
    },
  ] as const;

  for (const { name, installed, open } of appCases)
    for (const windowOpen of [false, true])
      it.live(
        `an app that ${name}, with the window ${windowOpen ? "open" : "closed"}, is ${windowOpen ? open : name === "equals the installed one" ? "left alone" : "replaced"}`,
        () =>
          Effect.gen(function* () {
            const w = yield* world(newFiles(appFiles(installed)));
            writeStage(`${w.root}/stage`, newFiles(appFiles({})));
            publish(`${w.root}/dist`, version, `${w.root}/stage`);
            if (windowOpen) {
              const program = `${w.home}/app/pico.app/Contents/MacOS/pico`;
              yield* Effect.promise(() =>
                Bun.$`rm -f ${program} && cp /bin/sleep ${program} && codesign --force -s - ${program}`.quiet(),
              );
              yield* spawned({ args: ["300"], root: w.root, runtime: [program] });
            }
            const updated = yield* w.update();
            const app = `${w.home}/app/pico.app/Contents/Resources/app`;
            if (windowOpen && open === "refused") {
              expect(updated.code).toBe(1);
              expect(updated.stderr).toContain("pico's window is open");
              expect(yield* fileText(`${app}/main.js`)).toBe("old loader\n");
              expect(yield* entries(`${w.cached}/${version}`)).toContain("release");
              expect(yield* entries(`${w.home}/versions`)).toEqual(["dev"]);
              return;
            }
            expect(updated.code, updated.stderr).toBe(0);
            expect(yield* fileText(`${app}/main.js`)).toBe("loader\n");
            expect(yield* fileText(`${app}/window/main.js`)).toBe(
              windowOpen && name === "differs only in the window's code"
                ? "window 0\n"
                : "window 1\n",
            );
          }).pipe(Effect.scoped),
        120_000,
      );
});
