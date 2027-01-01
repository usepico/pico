// Takes the pictures of plugins' READMEs from the real desktop app, all in one window on one home.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Cause from "effect/Cause";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import type { Page } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory, writeFile } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, shownOnLinux, type Window } from "../electron.ts";
import { picoHomeWith, scriptOn, startDaemon } from "../pico.ts";
import { openFromMenu, promise, panels, sessionRow, settled, tabIn } from "../window-tabs.ts";
import {
  pictureOf,
  type Limit,
  type Mark,
  type PluginShots,
  type Scene,
  type Shot,
} from "./define.ts";

type Outcome =
  | { readonly path: string; readonly png: Uint8Array }
  | { readonly path: string; readonly failed: string };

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

const regionOf = (
  page: Page,
  selectors: ReadonlyArray<string>,
  limit: Limit | undefined,
  space: number,
) =>
  page.evaluate(
    ({ each, around, most }) => {
      const boxes = each.map((selector) => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        if (box === undefined) throw new Error(`no element matches ${selector}`);
        return box;
      });
      const left = Math.max(0, Math.min(...boxes.map((box) => box.left)) - around);
      const top = Math.max(0, Math.min(...boxes.map((box) => box.top)) - around);
      const right = Math.min(innerWidth, Math.max(...boxes.map((box) => box.right)) + around);
      const bottom = Math.min(innerHeight, Math.max(...boxes.map((box) => box.bottom)) + around);
      return {
        x: left,
        y: top,
        width: Math.min(right - left, most?.width ?? Infinity),
        height: Math.min(bottom - top, most?.height ?? Infinity),
      };
    },
    { each: selectors, around: space, most: limit },
  );

const firstLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split("\n")[0];

const step = <A>(what: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new ShotFailed({
        message: `${what}: ${firstLine(cause)}`,
      }),
  });

const cleanUp = (page: Page) =>
  Effect.tryPromise(async () => {
    await unmarked(page);
    await page.keyboard.press("Escape");
  }).pipe(Effect.ignore);

const shoot = (window: Window, plugin: string, shot: Shot) =>
  Effect.gen(function* () {
    const path = pictureOf(plugin, shot.name);
    const { page } = window;
    const tab = tabIn(window, 0, "Sessions");
    const opened = yield* step("looking for the Sessions tab", () => tab.count());
    if (opened === 0) yield* openFromMenu(window, 0, "Sessions");
    else yield* step("opening the Sessions tab", () => tab.click());
    yield* step(`opening session ${shot.session}`, () =>
      sessionRow(window, shot.session).click({ timeout: patience }),
    );
    const { act } = shot;
    if (act !== undefined) yield* step("its steps", () => act(page));
    yield* step(`waiting for ${shot.wait}`, () =>
      page.waitForSelector(shot.wait, { state: "visible", timeout: patience }),
    );
    const png = yield* step("taking the picture", async () => {
      await page.mouse.move(0, 0);
      if (shot.marks !== undefined) await markOver(page, shot.marks);
      const clip = await regionOf(page, shot.shoot, shot.limit, shot.margin ?? margin);
      return new Uint8Array(await page.screenshot({ clip, animations: "disabled", caret: "hide" }));
    });
    return { path, png } satisfies Outcome;
  });

// A shot that fails is one row of the result, and the next shot starts from a window with no marks and no popup.
const attempt = (window: Window, plugin: string, shot: Shot) =>
  shoot(window, plugin, shot).pipe(
    Effect.catchCause((cause) => {
      const error = Cause.squash(cause);
      const path = pictureOf(plugin, shot.name);
      const failed = error instanceof ShotFailed ? error.message : Cause.pretty(cause);
      return Effect.succeed({ path, failed } satisfies Outcome);
    }),
    Effect.ensuring(cleanUp(window.page)),
  );

const shotsOf = (plugins: ReadonlyArray<PluginShots>) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith();
    yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const sent = new Map<string, number>();
    const create = (session: string, project: string, workspace: string) =>
      Effect.gen(function* () {
        if (sent.has(session)) return;
        sent.set(session, 0);
        yield* script("pico/loop/create", { id: session, cwd: project, model });
        yield* script("pico/workspaces/open", { workspace, session });
      });
    const sceneIn = (project: string, workspace: string): Scene => ({
      file: (relative, text) => {
        const folder = relative.slice(0, Math.max(0, relative.lastIndexOf("/")));
        return Effect.andThen(
          makeDirectory(folder === "" ? project : `${project}/${folder}`),
          writeFile(`${project}/${relative}`, text),
        );
      },
      bytes: (relative, data) => {
        const folder = relative.slice(0, Math.max(0, relative.lastIndexOf("/")));
        return Effect.andThen(
          makeDirectory(folder === "" ? project : `${project}/${folder}`),
          Effect.promise(() => Bun.write(`${project}/${relative}`, data)),
        );
      },
      create: (session) => create(session, project, workspace),
      call: script,
      chat: (session, message) =>
        Effect.gen(function* () {
          yield* create(session, project, workspace);
          const before = sent.get(session) ?? 0;
          sent.set(session, before + 1);
          yield* script("pico/loop/send", {
            session,
            id: `${session.slice(0, 10)}${session.slice(-8)}${String(before).padStart(8, "0")}`,
            text: message,
          });
          yield* settled(
            script("pico/transcript/read", {
              session,
              where: { _tag: "In", field: "kind", values: ["run-end"] },
            }).pipe(
              Effect.map((read) => (read as { entries: ReadonlyArray<unknown> }).entries.length),
            ),
            (runs) => runs === before + 1,
            "30 seconds",
          );
        }),
    });
    const unprepared = new Map<string, string>();
    for (const each of plugins)
      yield* Effect.suspend(() =>
        Effect.gen(function* () {
          const project = `${home.dir}/${each.plugin}/demo`;
          yield* makeDirectory(project);
          const { id } = (yield* script("pico/workspaces/create", {
            name: "demo",
            projects: [project],
          })) as { readonly id: string };
          yield* each.prepare(sceneIn(project, id));
        }),
      ).pipe(
        Effect.catchCause((cause) => {
          const reason = firstLine(Cause.squash(cause));
          unprepared.set(each.plugin, `preparing its data: ${reason}`);
          return Effect.void;
        }),
      );
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: [
        "--home",
        home.home,
        `--force-device-scale-factor=${deviceScale}`,
        // a part of a tile painted again anti-aliases its edges slightly differently from a full paint
        "--disable-partial-raster",
      ],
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
    const taken: Array<Outcome> = [];
    for (const each of plugins)
      for (const shot of each.shots) {
        const failed = unprepared.get(each.plugin);
        taken.push(
          failed === undefined
            ? yield* attempt(window, each.plugin, shot)
            : { path: pictureOf(each.plugin, shot.name), failed },
        );
      }
    return taken;
  });

export const takeShots = (plugins: ReadonlyArray<PluginShots>) =>
  shotsOf(plugins).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer));
