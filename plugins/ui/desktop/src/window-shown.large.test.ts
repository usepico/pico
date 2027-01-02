// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off globalTimers:off
import { expect, layer } from "@effect/vitest";
import { existsSync, readFileSync } from "node:fs";
import * as Effect from "effect/Effect";
import type { ElectronApplication } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, startUnattached } from "../test/electron.ts";

const visibleWindows = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((each) => each.isVisible()),
  );

const focusedWindows = (app: ElectronApplication) =>
  app.evaluate(
    ({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((each) => each.isFocused()).length,
  );

const expected = process.platform === "linux";

layer(BuiltApp.layer, { excludeTestServices: true, timeout: "2 minutes" })(
  "a window that openApp opens",
  (it) => {
    it.effect(
      "is shown without focus on Linux and hidden elsewhere, also a window opened later",
      () =>
        Effect.gen(function* () {
          const dir = yield* BuiltApp;
          const home = yield* tempDir;
          const { app, page } = yield* openApp(dir, {
            userData: yield* tempDir,
            args: ["--home", home],
            env: envWith(home),
          });
          yield* Effect.promise(() => page.waitForLoadState("load"));
          yield* Effect.promise(async () => {
            await app.evaluate(async ({ BrowserWindow }) => {
              const later = new BrowserWindow({ show: false });
              await later.loadURL("about:blank");
            });
            await expect
              .poll(() => visibleWindows(app), { timeout: 10_000 })
              .toEqual([expected, expected]);
            expect(await focusedWindows(app)).toBe(0);
          });
        }).pipe(Effect.scoped),
      90_000,
    );

    it.effect(
      "gets no mouse event from a pointer that rests on the display when another window opens over it",
      () =>
        Effect.gen(function* () {
          const dir = yield* BuiltApp;
          const home = yield* tempDir;
          const { app, page } = yield* openApp(dir, {
            userData: yield* tempDir,
            args: ["--home", home],
            env: envWith(home),
          });
          yield* Effect.promise(async () => {
            await page.waitForLoadState("load");
            await page.evaluate(() => {
              const seen: Array<string> = [];
              Object.assign(window, { seenMouse: seen });
              for (const type of ["mouseover", "mousemove", "mouseleave", "mouseout"])
                document.addEventListener(type, () => seen.push(type), true);
              document.documentElement.addEventListener("mouseleave", () =>
                seen.push("mouseleave"),
              );
            });
            await app.evaluate(async ({ BrowserWindow }) => {
              const [first] = BrowserWindow.getAllWindows();
              const over = new BrowserWindow({ show: false, ...first?.getBounds() });
              await over.loadURL("about:blank");
              Object.assign(globalThis, { over });
            });
            await expect
              .poll(
                () =>
                  app.evaluate(({ BrowserWindow }) =>
                    BrowserWindow.getAllWindows().map((each) => each.isVisible()),
                  ),
                { timeout: 10_000 },
              )
              .toEqual([expected, expected]);
            await app.evaluate(({ BrowserWindow }) =>
              BrowserWindow.getAllWindows()
                .at(-1)
                ?.webContents.executeJavaScript(
                  "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))",
                ),
            );
            expect(await page.evaluate(() => Reflect.get(window, "seenMouse"))).toEqual([]);
          });
        }).pipe(Effect.scoped),
      90_000,
    );

    it.effect(
      "has a page that is ready to show, visible and painting frames while its window is never shown",
      () =>
        Effect.gen(function* () {
          const dir = yield* BuiltApp;
          const home = yield* tempDir;
          const report = `${yield* tempDir}/shown.json`;
          yield* startUnattached(dir, {
            userData: yield* tempDir,
            args: ["--home", home],
            env: { ...envWith(home), PICO_TEST_SHOWN_REPORT: report },
          });
          const seen = yield* Effect.promise(async () => {
            for (let waited = 0; waited < 60_000; waited += 100) {
              if (existsSync(report)) return JSON.parse(readFileSync(report, "utf8")) as unknown;
              await new Promise((done) => setTimeout(done, 100));
            }
            return "no report";
          });
          expect(seen).toMatchObject({ state: "visible", readyToShow: true });
          expect(Reflect.get(Object(seen), "frames")).toBeGreaterThanOrEqual(1);
        }).pipe(Effect.scoped),
      90_000,
    );

    it.effect(
      "stays hidden once ready to show when it is opened with the hidden option",
      () =>
        Effect.gen(function* () {
          const dir = yield* BuiltApp;
          const home = yield* tempDir;
          const { app, page } = yield* openApp(dir, {
            userData: yield* tempDir,
            args: ["--home", home],
            env: envWith(home),
            hidden: true,
          });
          yield* Effect.promise(async () => {
            await page.waitForLoadState("load");
            const visible = await app.evaluate(async ({ BrowserWindow }) => {
              const later = new BrowserWindow({ show: false });
              const ready = new Promise<void>((done) => later.once("ready-to-show", () => done()));
              await later.loadURL("about:blank");
              await ready;
              return BrowserWindow.getAllWindows().map((each) => each.isVisible());
            });
            expect(visible).toEqual([false, false]);
          });
        }).pipe(Effect.scoped),
      90_000,
    );
  },
);
