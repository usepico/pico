// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off
import { expect, layer } from "@effect/vitest";
import { readFileSync } from "node:fs";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { picoHome, startServer } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, startUnattached } from "../test/electron.ts";
import { BarePage, daemonOf, putPage } from "../test/page.ts";

type Mode = "close" | "quit" | "cancel" | "hang" | "hang without handlers" | "self close";

// Starts the built app with a page that handles leaving, as the test harness sets up for the mode, and reads what
// the page and its sandboxed frame sent as they went and how long the app took to end after the last ask.
const run = (mode: Mode) =>
  Effect.gen(function* () {
    const dir = yield* BuiltApp;
    const { home, serverDir } = yield* picoHome;
    const page = yield* BarePage;
    yield* putPage(home, page, []);
    yield* startServer(home, serverDir, [
      daemonOf(Effect.succeed({ page: page.id, plugins: [], restricted: null })),
    ]);
    const file = `${yield* tempDir}/leaves.txt`;
    const child = yield* startUnattached(dir, {
      userData: yield* tempDir,
      args: ["--home", home],
      env: {
        ...envWith(home),
        PICO_TEST_LEAVING: mode,
        PICO_TEST_LEAVES: file,
        PICO_TEST_LEAVING_FRAME: `/${page.id}/frame.html`,
      },
    });
    const exited = yield* Effect.promise(
      () => new Promise<number>((resolve) => child.once("exit", () => resolve(Date.now()))),
    ).pipe(Effect.timeout("40 seconds"));
    const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
    const asked = lines
      .filter((line) => line.startsWith("/asked "))
      .map((line) => Number(line.slice(7)));
    return {
      leaves: lines.filter((line) => line.startsWith("/leave/")).sort(),
      alive: lines.filter((line) => line.startsWith("/alive ")),
      warnings: lines.filter((line) => line.startsWith("/warning ")),
      asks: asked.length,
      took: exited - (asked.at(-1) ?? 0),
    };
  });

const all = ["beforeunload", "pagehide", "unload"]
  .flatMap((event) => [`/leave/frame/${event}`, `/leave/page/${event}`])
  .sort();

layer(Layer.merge(BuiltApp.layer, BarePage.layer), {
  excludeTestServices: true,
  timeout: "2 minutes",
})("closing the desktop window with a page and a sandboxed frame that handle leaving", (it) => {
  it.effect(
    "runs the beforeunload, pagehide and unload handlers of the page and the frame when the window closes",
    () =>
      Effect.gen(function* () {
        expect((yield* run("close")).leaves).toStrictEqual(all);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "runs them when the app quits",
    () =>
      Effect.gen(function* () {
        expect((yield* run("quit")).leaves).toStrictEqual(all);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "stays open while a beforeunload handler cancels, asks again at each close, and closes once the handler lets go",
    () =>
      Effect.gen(function* () {
        const result = yield* run("cancel");
        // Twelve closes are cancelled, one more than the ten listeners of an event that Node warns about.
        expect(result.alive).toStrictEqual(Array.from({ length: 12 }, () => "/alive true"));
        expect(result.warnings).toStrictEqual([]);
        expect(result.leaves.filter((line) => line === "/leave/page/beforeunload")).toHaveLength(
          13,
        );
        expect(result.leaves.filter((line) => line.endsWith("/unload"))).toStrictEqual([
          "/leave/frame/unload",
          "/leave/page/unload",
        ]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "closes the window when the page closes itself",
    () =>
      Effect.gen(function* () {
        const { took } = yield* run("self close");
        expect(took).toBeLessThan(10_000);
      }).pipe(Effect.scoped),
    120_000,
  );

  // Chromium's own wait for a page that never answers its beforeunload is about a second, on top of the 3 s
  // the window waits for the page to write. The base's BrowserWindow takes as long.
  it.effect(
    "is gone within 10 seconds of a close when the page's script never ends, with and without handlers",
    () =>
      Effect.gen(function* () {
        for (const mode of ["hang", "hang without handlers"] as const) {
          const { took } = yield* run(mode);
          console.warn(`${mode}: gone ${took} ms after the close`);
          expect(took, mode).toBeLessThan(10_000);
        }
      }).pipe(Effect.scoped),
    120_000,
  );
});
