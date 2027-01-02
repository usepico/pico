// @effect-diagnostics nodeBuiltinImport:off
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, startUnattached } from "../test/electron.ts";
import { savedHosts } from "../test/hosts.ts";
import { promise } from "../test/layout-window.ts";

const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

// Writes a page of the home whose window code is the app's own copy with a line more, so that it loads and is
// not the code that runs, and makes it the current page.
const bringPage = (home: string, id: string, copy: string) => {
  const desktop = `${home}/page/${id}/desktop`;
  mkdirSync(desktop, { recursive: true });
  const main = `${readFileSync(`${copy}/main.js`, "utf8")}\n// page ${id}\n`;
  const preload = readFileSync(`${copy}/preload.cjs`);
  const layerPreload = readFileSync(`${copy}/layer-preload.cjs`);
  const index = "<!doctype html><p>the page</p>";
  writeFileSync(`${desktop}/index.html`, index);
  writeFileSync(`${desktop}/main.js`, main);
  writeFileSync(`${desktop}/preload.cjs`, preload);
  writeFileSync(`${desktop}/layer-preload.cjs`, layerPreload);
  writeFileSync(`${desktop}/package.json`, '{"type":"module"}\n');
  const file = (path: string, bytes: Uint8Array | string, type: string) => ({
    path,
    sha256: sha(bytes),
    size: Buffer.byteLength(bytes),
    type,
  });
  writeFileSync(
    `${home}/page/${id}/page.json`,
    JSON.stringify({
      id,
      version: "1",
      shells: { desktop: [file("index.html", index, "text/html")], phone: [] },
      code: {
        desktop: [
          file("main.js", main, "text/javascript"),
          file("preload.cjs", preload, "text/javascript"),
        ],
        phone: [],
      },
    }),
  );
  writeFileSync(
    `${home}/page/current.json`,
    JSON.stringify({ page: id, plugins: [], previous: null, pid: 1 }),
  );
};

const linesOf = (log: string, kind: string) =>
  (existsSync(log) ? readFileSync(log, "utf8") : "")
    .split("\n")
    .filter((line) => line.startsWith(`${kind} `));

// Whether the app with the nth start of the log has loaded a page.
const loadedBy = (log: string, start: number) => () => {
  const pid = linesOf(log, "start")[start - 1]?.split(" ")[1];
  return pid !== undefined && linesOf(log, "loaded").some((line) => line.split(" ")[1] === pid);
};

const waitFor = (log: string, what: string, ready: () => boolean) =>
  promise(async () => {
    await expect
      .poll(ready, {
        timeout: 60_000,
        interval: 100,
        message: `${what}\n${existsSync(log) ? readFileSync(log, "utf8") : "no log"}`,
      })
      .toBe(true);
  });

layer(BuiltApp.layer, { excludeTestServices: true, timeout: "5 minutes" })(
  "the app that starts again for new window code",
  (it) => {
    it.effect(
      "really starts again, twice in a row, with the arguments it had and the flag once, and gets the lock of its user data folder each time",
      () =>
        Effect.gen(function* () {
          const dir = yield* BuiltApp;
          const userData = yield* tempDir;
          const scratch = yield* tempDir;
          const home = yield* tempDir;
          const log = `${scratch}/launch.log`;
          const gate = `${scratch}/gate`;
          const env = {
            ...envWith(yield* tempDir),
            PICO_TEST_LAUNCH_LOG: log,
            PICO_TEST_RELAUNCH_GATE: gate,
            PICO_TEST_OWNER_SURVIVES_RESTART: "1",
          };
          // Every app of the chain is a process of its own that the test did not start after the first.
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              for (const line of linesOf(log, "start")) {
                const [, pid] = line.split(" ");
                try {
                  process.kill(Number(pid), "SIGKILL");
                } catch {
                  // Already gone.
                }
              }
            }),
          );
          yield* startUnattached(dir, { userData, args: ["--home", home], env });
          // With no page the app waits for one, then finds that the page's window code is not its own.
          yield* waitFor(log, "the first app waits", loadedBy(log, 1));
          bringPage(home, "0123456789ab", `${dir}/window`);
          yield* waitFor(log, "the first relaunch", () => linesOf(log, "relaunch").length === 1);
          // The next app finds no page, so that it waits and asks again once the page is there.
          rmSync(`${home}/page/current.json`);
          writeFileSync(`${gate}.1`, "");
          yield* waitFor(log, "the second app", () => linesOf(log, "start").length === 2);
          yield* waitFor(log, "the second app waits", loadedBy(log, 2));
          bringPage(home, "ba9876543210", `${dir}/window`);
          yield* waitFor(log, "the second relaunch", () => linesOf(log, "relaunch").length === 2);
          writeFileSync(`${gate}.2`, "");
          yield* waitFor(log, "the third app shows the page", () =>
            linesOf(log, "loaded").some((line) => line.includes('"the page"')),
          );
          const starts = linesOf(log, "start").map((line) => {
            const [, pid, lock, args] = line.split(" ");
            return { pid, lock, args: JSON.parse(`${args}`) as Array<string> };
          });
          expect(starts.map(({ lock }) => lock)).toStrictEqual(["true", "true", "true"]);
          expect(new Set(starts.map(({ pid }) => pid)).size).toBe(3);
          const flagged = [...(starts[0]?.args ?? []), "--pico-relaunched"];
          expect(starts[1]?.args).toStrictEqual(flagged);
          expect(starts[2]?.args).toStrictEqual(flagged);
          expect(savedHosts(userData).current).toBe(home);
          appendFileSync(log, "checked\n");
        }),
      120_000,
    );
  },
);
