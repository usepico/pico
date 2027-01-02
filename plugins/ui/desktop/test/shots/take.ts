// @effect-diagnostics nodeBuiltinImport:off
// Takes the pictures of plugins' READMEs from the real desktop app: one window on one home for the plugins that
// share a home, and one more of each plugin that asks for a home of its own.
import { writeFileSync } from "node:fs";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Cause from "effect/Cause";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import type { Page } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { partitionOf } from "@usepico/ui-desktop/socket-rule";
import { makeDirectory, writeFile } from "@usepico/ui-page/testing";
import { decode, encode, over } from "./png.ts";
import { BuiltApp, envWith, openApp, shownOnLinux, type Window } from "../electron.ts";
import { phoneWindow } from "../phone-window.ts";
import { picoHomeWith, scriptOn, startDaemon } from "../pico.ts";
import { written } from "../user-plugins.ts";
import { openFromMenu, promise, panels, sessionRow, settled, tabIn } from "../window-tabs.ts";
import {
  pictureOf,
  type Limit,
  type Mark,
  type PluginShots,
  type Shot,
  type Workspace,
} from "./define.ts";

type Outcome =
  | { readonly path: string; readonly png: Uint8Array }
  | { readonly path: string; readonly failed: string };

const model = { provider: "anthropic", model: "claude-fable-5" };
const windowSize = { width: 1200, height: 800 };
const deviceScale = 2;
const margin = 12;

const harborId = "0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9";
const harborKey = (home: string) =>
  partitionOf({ _tag: "Home", serverDir: `${home}/data/@usepico/server` });
const patience = 20_000;
const settleFor = 250;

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
        left: `${Math.max(0, box.left - 10)}px`,
        top: `${Math.max(0, box.top - 10)}px`,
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

// The Linux runner draws a classic scrollbar in every scrolling area, and pictures of the settings page and of the
// session list came out with a stray pixel in about one launch in three.
const withoutScrollbars = (page: Page) =>
  page.evaluate(() => {
    const style = document.createElement("style");
    style.id = "readme-shots-style";
    style.textContent = "* { scrollbar-width: none !important; }";
    document.head.append(style);
  });

const withScrollbars = (page: Page) =>
  page.evaluate(() => document.getElementById("readme-shots-style")?.remove());

// The app's own page, which holds the name of the host at the start of the strip, is a view above the page that a
// screenshot of the page does not hold.
const appPage = (window: Window) =>
  window.app.evaluate(async ({ BaseWindow, WebContentsView }, scaleFactor) => {
    for (const each of BaseWindow.getAllWindows())
      for (const view of each.contentView.children)
        if (
          view instanceof WebContentsView &&
          view.webContents.getURL().startsWith("data:text/html")
        )
          return (await view.webContents.capturePage(undefined, { stayHidden: true }))
            .toPNG({ scaleFactor })
            .toString("base64");
    return "";
  }, deviceScale);

const capture = async (page: Page, shot: Shot, window?: Window) => {
  const clip = await regionOf(page, shot.shoot, shot.limit, shot.margin ?? margin);
  const taken = Buffer.from(await page.screenshot({ clip, animations: "disabled", caret: "hide" }));
  if (window === undefined) return taken;
  const named = await appPage(window);
  if (named === "") return taken;
  const base = decode(taken);
  const scale = base.width / clip.width;
  return Buffer.from(
    encode(
      over(
        base,
        decode(Buffer.from(named, "base64")),
        Math.round(-clip.x * scale),
        Math.round(-clip.y * scale),
      ),
    ),
  );
};

// The window paints a little after a step: the first capture of a page differed from the next ones, and a
// notice went away a second later. The picture is the one that three captures in a row, a quarter of a second
// apart, agree on.
export const stillPicture = async (page: Page, shot: Shot, window?: Window) => {
  let held = [await capture(page, shot, window)];
  for (let tries = 0; tries < 40; tries += 1) {
    await page.waitForTimeout(settleFor);
    const next = await capture(page, shot, window);
    held = held.every((each) => each.equals(next)) ? [...held, next] : [next];
    if (held.length === 3) return new Uint8Array(next);
  }
  throw new Error("it kept changing for 10 seconds");
};

const cleanUp = (page: Page) =>
  Effect.tryPromise(async () => {
    await unmarked(page);
    await withScrollbars(page);
    await page.keyboard.press("Escape");
  }).pipe(Effect.ignore);

// The page of a shot, and the desktop window around it; a picture of the phone's page has no desktop window.
interface Target {
  readonly page: Page;
  readonly window?: Window;
}

const shoot = ({ page, window }: Target, plugin: string, shot: Shot) =>
  Effect.gen(function* () {
    const path = pictureOf(plugin, shot.name);
    const { act, session, list } = shot;
    if (window !== undefined && (session !== undefined || list === true)) {
      const tab = tabIn(window, "Sessions");
      const opened = yield* step("looking for the Sessions tab", () => tab.count());
      if (opened === 0) yield* openFromMenu(window, "Sessions");
      else yield* step("opening the Sessions tab", () => tab.click());
      if (session !== undefined)
        yield* step(`opening session ${session}`, () =>
          sessionRow(window, session).click({ timeout: patience }),
        );
    }
    if (act !== undefined) yield* step("its steps", () => act(page));
    yield* step(`waiting for ${shot.wait}`, () =>
      page.waitForSelector(shot.wait, { state: "visible", timeout: patience }),
    );
    const png = yield* step("taking the picture", async () => {
      await page.mouse.move(0, 0);
      if (shot.withoutScrollbars === true) await withoutScrollbars(page);
      if (shot.marks !== undefined) await markOver(page, shot.marks);
      return await stillPicture(page, shot, window);
    });
    return { path, png } satisfies Outcome;
  });

// A shot that fails is one row of the result, and the next shot starts from a window with no marks and no popup.
const attempt = (target: Target, plugin: string, shot: Shot) =>
  shoot(target, plugin, shot).pipe(
    Effect.catchCause((cause) => {
      const error = Cause.squash(cause);
      const path = pictureOf(plugin, shot.name);
      const failed = error instanceof ShotFailed ? error.message : Cause.pretty(cause);
      return Effect.succeed({ path, failed } satisfies Outcome);
    }),
    Effect.ensuring(cleanUp(target.page)),
  );

// A zone where the time is about noon, so that the day the page's clock reads is that of the rows written in the
// hours before it, whatever hour the run starts.
const noonZone = (now: number) => {
  const east = ((12 - (Math.floor(now / 3_600_000) % 24) + 36) % 24) - 12;
  return east === 0 ? "UTC" : `Etc/GMT${east > 0 ? "-" : "+"}${Math.abs(east)}`;
};

const shotsOf = (plugins: ReadonlyArray<PluginShots>) =>
  Effect.gen(function* () {
    const [first] = plugins;
    const own =
      plugins.length === 1 && first !== undefined && first.home === "own" ? first : undefined;
    const home = yield* picoHomeWith(own?.toml);
    for (const [folder, files] of Object.entries(own?.plugins ?? {}))
      yield* written(home.home, folder, files);
    yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const sent = new Map<string, number>();
    const workspaceIn = (plugin: string, name: string) =>
      Effect.gen(function* () {
        const project = `${home.dir}/${plugin}/${name}`;
        yield* makeDirectory(project);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name,
          projects: [project],
        })) as { readonly id: string };
        const create = (session: string) =>
          Effect.gen(function* () {
            if (sent.has(session)) return;
            sent.set(session, 0);
            yield* script("pico/loop/create", { id: session, cwd: project, model });
            yield* script("pico/workspaces/open", { workspace, session });
          });
        const send = (session: string, message: string) =>
          Effect.gen(function* () {
            yield* create(session);
            const before = sent.get(session) ?? 0;
            sent.set(session, before + 1);
            yield* script("pico/loop/send", {
              session,
              id: `${session.slice(0, 10)}${session.slice(-8)}${String(before).padStart(8, "0")}`,
              text: message,
            });
            return before + 1;
          });
        return {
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
          create,
          send: (session, message) => Effect.asVoid(send(session, message)),
          chat: (session, message) =>
            Effect.gen(function* () {
              const runs = yield* send(session, message);
              yield* settled(
                script("pico/transcript/read", {
                  session,
                  where: { _tag: "In", field: "kind", values: ["run-end"] },
                }).pipe(
                  Effect.map(
                    (read) => (read as { entries: ReadonlyArray<unknown> }).entries.length,
                  ),
                ),
                (ended) => ended === runs,
                "90 seconds",
              );
            }),
        } satisfies Workspace;
      });
    const unprepared = new Map<string, string>();
    const clocks = new Map<string, number>();
    for (const each of plugins)
      yield* Effect.suspend(() => {
        let demo: Workspace | undefined;
        const inDemo = Effect.suspend(() =>
          demo === undefined
            ? Effect.tap(workspaceIn(each.plugin, "demo"), (made) =>
                Effect.sync(() => void (demo = made)),
              )
            : Effect.succeed(demo),
        );
        return each.prepare({
          file: (relative, text) => Effect.flatMap(inDemo, (it) => it.file(relative, text)),
          bytes: (relative, data) => Effect.flatMap(inDemo, (it) => it.bytes(relative, data)),
          create: (session) => Effect.flatMap(inDemo, (it) => it.create(session)),
          send: (session, message) => Effect.flatMap(inDemo, (it) => it.send(session, message)),
          chat: (session, message) => Effect.flatMap(inDemo, (it) => it.chat(session, message)),
          call: script,
          workspace: (name) => workspaceIn(each.plugin, name),
          clock: (now) =>
            each.home === "own"
              ? Effect.sync(() => void clocks.set(each.plugin, now))
              : Effect.die("clock needs home: own"),
        });
      }).pipe(
        Effect.catchCause((cause) => {
          const reason = firstLine(Cause.squash(cause));
          unprepared.set(each.plugin, `preparing its data: ${reason}`);
          return Effect.void;
        }),
      );
    const [clock] = clocks.values();
    const paint = [
      `--force-device-scale-factor=${deviceScale}`,
      // a part of a tile painted again anti-aliases its edges slightly differently from a full paint
      "--disable-partial-raster",
    ];
    const zone = clock === undefined ? {} : { TZ: noonZone(clock) };
    const fixClock = (page: Page) =>
      step("setting the clock", async () => {
        if (clock === undefined) return;
        await page.clock.setFixedTime(clock);
        await page.reload();
      });
    const target: Target =
      own !== undefined && "phone" in own
        ? yield* Effect.gen(function* () {
            const { page } = yield* phoneWindow(home.home, {
              args: paint,
              env: { ...envWith(yield* tempDir), ...zone },
            });
            yield* fixClock(page);
            return { page };
          })
        : yield* Effect.gen(function* () {
            // The window shows "Harbor" with a fixed icon whatever computer takes the picture: the list is written before
            // the start, and the app's own page is not let ask the pico for its id.
            const userData = yield* tempDir;
            writeFileSync(
              `${userData}/hosts.json`,
              JSON.stringify({
                current: harborKey(home.home),
                hosts: [
                  {
                    key: harborKey(home.home),
                    hostId: harborId,
                    name: "Harbor",
                    routes: [{ _tag: "Local", home: home.home }],
                  },
                ],
              }),
            );
            const window = yield* openApp(yield* BuiltApp, {
              userData,
              args: ["--home", home.home, ...paint],
              env: { ...envWith(yield* tempDir), ...zone, PICO_TEST_NO_HOST_IDS: "1" },
            });
            yield* shownOnLinux(window);
            yield* settled(panels(window), (shown) => shown.length === 1, "30 seconds");
            const size = (own !== undefined && "size" in own && own.size) || windowSize;
            yield* promise(() =>
              window.app.evaluate(
                ({ BrowserWindow }, wanted) =>
                  BrowserWindow.getAllWindows()[0]?.setContentSize(wanted.width, wanted.height),
                size,
              ),
            );
            yield* settled(
              promise(() => window.page.evaluate(() => innerWidth)),
              (width) => width === size.width,
              "15 seconds",
            );
            if (clock !== undefined) {
              yield* fixClock(window.page);
              yield* settled(panels(window), (shown) => shown.length === 1, "30 seconds");
            }
            return { page: window.page, window };
          });
    const taken: Array<Outcome> = [];
    for (const each of plugins)
      for (const shot of each.shots) {
        const failed = unprepared.get(each.plugin);
        taken.push(
          failed === undefined
            ? yield* attempt(target, each.plugin, shot)
            : { path: pictureOf(each.plugin, shot.name), failed },
        );
      }
    return taken;
  });

// The plugins that share a home are taken first, then each plugin with a home of its own.
export const takeShots = (plugins: ReadonlyArray<PluginShots>) =>
  Effect.gen(function* () {
    const isOwn = ({ home }: PluginShots) => home === "own";
    const runs = [
      plugins.filter((each) => !isOwn(each)),
      ...plugins.filter(isOwn).map((each) => [each]),
    ].filter((run) => run.length > 0);
    const taken: Array<Outcome> = [];
    for (const run of runs)
      taken.push(
        ...(yield* Effect.scoped(shotsOf(run)).pipe(
          // A home that cannot start costs the pictures of its own plugins, not those of the other homes.
          Effect.catchCause((cause) =>
            Effect.succeed(
              run.flatMap((each) =>
                each.shots.map((shot): Outcome => ({
                  path: pictureOf(each.plugin, shot.name),
                  failed: `starting its home: ${firstLine(Cause.squash(cause))}`,
                })),
              ),
            ),
          ),
        )),
      );
    return taken;
  }).pipe(Effect.provide(BunFileSystem.layer));
