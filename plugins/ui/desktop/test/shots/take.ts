// Takes the pictures of plugins' READMEs from the real desktop app, all in one window on one home.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import type { Page } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory, writeFile } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, shownOnLinux, type Window } from "../electron.ts";
import { picoHomeWith, scriptOn, startDaemon } from "../pico.ts";
import { openFromMenu, promise, panels, sessionRow, settled, tabIn } from "../window-tabs.ts";
import { pictureOf, type Mark, type PluginShots, type Scene, type Shot } from "./define.ts";

export interface Taken {
  readonly path: string;
  readonly png: Uint8Array;
}

const model = { provider: "anthropic", model: "claude-fable-5" };
const windowSize = { width: 1200, height: 800 };
const deviceScale = 2;
const margin = 12;
const patience = 20_000;

class ShotFailed extends Data.TaggedError("pico/ui-desktop/ShotFailed")<{
  readonly message: string;
}> {}

const markOver = (page: Page, marks: ReadonlyArray<Mark>) =>
  page.evaluate((each) => {
    for (const { on, label } of each) {
      const box = document.querySelector(on)?.getBoundingClientRect();
      if (box === undefined) throw new Error(`no element matches ${on}`);
      const mark = document.createElement("div");
      mark.dataset["readmeMark"] = "";
      mark.textContent = label;
      Object.assign(mark.style, {
        position: "fixed",
        left: `${box.left - 10}px`,
        top: `${box.top - 10}px`,
        width: "22px",
        height: "22px",
        borderRadius: "11px",
        background: "#d6336c",
        color: "#fff",
        font: "600 13px/22px sans-serif",
        fontFamily: getComputedStyle(document.body).fontFamily,
        textAlign: "center",
        zIndex: "2147483647",
        pointerEvents: "none",
      });
      document.body.append(mark);
    }
  }, marks);

const unmarked = (page: Page) =>
  page.evaluate(() => {
    for (const mark of document.querySelectorAll("[data-readme-mark]")) mark.remove();
  });

const regionOf = (page: Page, selectors: ReadonlyArray<string>) =>
  page.evaluate(
    ({ each, space }) => {
      const boxes = each.map((selector) => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        if (box === undefined) throw new Error(`no element matches ${selector}`);
        return box;
      });
      const left = Math.max(0, Math.min(...boxes.map((box) => box.left)) - space);
      const top = Math.max(0, Math.min(...boxes.map((box) => box.top)) - space);
      const right = Math.min(innerWidth, Math.max(...boxes.map((box) => box.right)) + space);
      const bottom = Math.min(innerHeight, Math.max(...boxes.map((box) => box.bottom)) + space);
      return { x: left, y: top, width: right - left, height: bottom - top };
    },
    { each: selectors, space: margin },
  );

const step = <A>(path: string, what: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new ShotFailed({
        message: `${path}: ${what}: ${cause instanceof Error ? cause.message : String(cause)}`,
      }),
  }).pipe(Effect.orDie);

const shoot = (window: Window, plugin: string, shot: Shot) =>
  Effect.gen(function* () {
    const path = pictureOf(plugin, shot.name);
    const { page } = window;
    const tab = tabIn(window, 0, "Sessions");
    const opened = yield* step(path, "looking for the Sessions tab", () => tab.count());
    if (opened === 0) yield* openFromMenu(window, 0, "Sessions");
    else yield* step(path, "opening the Sessions tab", () => tab.click());
    yield* step(path, `opening session ${shot.session}`, () =>
      sessionRow(window, shot.session).click({ timeout: patience }),
    );
    const { act } = shot;
    if (act !== undefined) yield* step(path, "its steps", () => act(page));
    yield* step(path, `waiting for ${shot.wait}`, () =>
      page.locator(shot.wait).first().waitFor({ state: "visible", timeout: patience }),
    );
    const png = yield* step(path, "taking the picture", async () => {
      await page.mouse.move(0, 0);
      if (shot.marks !== undefined) await markOver(page, shot.marks);
      const clip = await regionOf(page, shot.shoot);
      const taken = await page.screenshot({ clip, animations: "disabled", caret: "hide" });
      await unmarked(page);
      return new Uint8Array(taken);
    });
    return { path, png } satisfies Taken;
  });

const shotsOf = (plugins: ReadonlyArray<PluginShots>) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith();
    yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/demo`;
    yield* makeDirectory(project);
    const { id } = (yield* script("pico/workspaces/create", {
      name: "demo",
      projects: [project],
    })) as { readonly id: string };
    const scene: Scene = {
      file: (relative, text) => writeFile(`${project}/${relative}`, text),
      chat: (session, message) =>
        Effect.gen(function* () {
          yield* script("pico/loop/create", { id: session, cwd: project, model });
          yield* script("pico/workspaces/open", { workspace: id, session });
          yield* script("pico/loop/send", {
            session,
            id: `${session.slice(0, 20)}SEND00`,
            text: message,
          });
        }),
    };
    for (const each of plugins) yield* each.prepare(scene);
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home.home, `--force-device-scale-factor=${deviceScale}`],
      env: envWith(yield* tempDir),
    });
    yield* shownOnLinux(window);
    yield* settled(panels(window), (shown) => shown.length === 1, "30 seconds");
    yield* promise(() =>
      window.app.evaluate(
        ({ BrowserWindow }, size) =>
          BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height),
        windowSize,
      ),
    );
    yield* settled(
      promise(() => window.page.evaluate(() => innerWidth)),
      (width) => width === windowSize.width,
      "15 seconds",
    );
    const taken: Array<Taken> = [];
    for (const each of plugins)
      for (const shot of each.shots) taken.push(yield* shoot(window, each.plugin, shot));
    return taken;
  });

export const takeShots = (plugins: ReadonlyArray<PluginShots>) =>
  shotsOf(plugins).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer));
