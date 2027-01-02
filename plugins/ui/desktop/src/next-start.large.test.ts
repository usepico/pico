import { expect, layer } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { drawn, quarters } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import { writeFile } from "@usepico/ui-page/testing";
import { a, attach, conversation, open, project, showTree } from "../test/drafts.ts";
import { BuiltApp, type Window } from "../test/electron.ts";
import type { Hooks } from "../test/layout-page.ts";
import {
  click,
  fieldValue,
  launch,
  newSpace,
  openFromMenu,
  panels,
  pickSidebar,
  promise,
  settled,
  shownIn,
  sidebar,
  spaces,
  statusOf,
} from "../test/layout-window.ts";
import { panelWith } from "../test/panel-with.ts";
import { newPage, pressNew, sessionsOf, treeShown } from "../test/new-session.ts";
import { changeUi, FirstParty, paletteOff, picoHomeWith, startDaemon } from "../test/pico.ts";
import { panel, written } from "../test/user-plugins.ts";

type Page = typeof globalThis & { readonly hooks: Hooks };

const connected = (window: Window) => settled(statusOf(window), (status) => status === "Connected");

const disconnected = (window: Window) =>
  settled(statusOf(window), (status) => status === "Disconnected");

// Marks the page the window has now, and tells whether it still has it and how often it loaded another.
const marked = ({ page }: Window) =>
  Effect.gen(function* () {
    let loads = 0;
    page.on("load", () => {
      loads += 1;
    });
    yield* promise(() => page.evaluate(() => Object.assign(globalThis, { marked: true })));
    return {
      // An evaluation that a new page interrupts fails.
      stays: promise(() => page.evaluate(() => "marked" in globalThis).catch(() => false)),
      loads: Effect.sync(() => loads),
    };
  });

const shows = (where: Effect.Success<ReturnType<typeof shownIn>>, text: string) =>
  promise(() => where.getByText(text, { exact: true }).waitFor({ timeout: 15_000 }));

const inHome = <A>(use: (fs: FileSystem.FileSystem) => Effect.Effect<A, unknown>) =>
  Effect.flatMap(FileSystem.FileSystem, use).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

const pagesIn = (home: string) =>
  Effect.map(
    inHome((fs) => fs.readDirectory(`${home}/page`)),
    (names) => names.filter((name) => name !== "current.json"),
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a window whose pico starts again", (it) => {
  it.effect(
    "keeps the page it has when no page half changed, and opens the new one once when one did, with each draft, its image, the Spaces and the sidebar as they were",
    () =>
      Effect.gen(function* () {
        const { home, daemon } = yield* project();
        yield* daemon.stop;
        yield* written(home.home, "clock", panel("clock", { text: "first text" }));
        const first = yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* showTree(window);
        yield* pickSidebar(window, "Sessions");
        yield* openFromMenu(window, "me/clock/panel");
        yield* shows(yield* shownIn(window), "first text");
        yield* newSpace(window);
        // A new Space starts with the sidebar of the one it was made from.
        yield* treeShown(window);
        yield* pressNew(window);
        yield* promise(() => newPage(window).field.fill("a new one, half do"));
        yield* attach(window, "shelf.png", yield* drawn(quarters(640, 400)));
        yield* open(window, a);
        yield* promise(() => conversation(window, a).field.fill("half a mess"));
        const page = yield* marked(window);
        const pages = yield* pagesIn(home.home);

        yield* first.stop;
        yield* disconnected(window);
        const second = yield* startDaemon(home);
        yield* connected(window);
        yield* Effect.sleep("1500 millis");
        expect(yield* page.stays).toBe(true);
        yield* second.stop;
        const index = `${home.home}/user/plugins/clock/src/index.ts`;
        const source = yield* inHome((fs) => fs.readFileString(index));
        yield* writeFile(index, source.replace("asked = 0", "asked = 40"));
        const third = yield* startDaemon(home);
        yield* connected(window);
        yield* click(window.page.locator(".pico-spaces"), "Space 1");
        const clock = yield* shownIn(window);
        yield* click(clock, "Ask");
        yield* shows(clock, "asked 41");
        expect(yield* page.stays).toBe(true);
        expect(yield* pagesIn(home.home)).toStrictEqual(pages);

        yield* click(window.page.locator(".pico-spaces"), "Space 2");
        const before = [yield* spaces(window), yield* panels(window)];
        yield* third.stop;
        yield* changeUi(home.home, "clock", (ui) => ui.replace("first text", "second text"));
        yield* startDaemon(home);
        yield* promise(() => window.page.waitForFunction(() => !("marked" in globalThis)));
        yield* promise(() => conversation(window, a).field.waitFor());
        yield* settled(
          Effect.all([spaces(window), panels(window)]),
          (shown) => JSON.stringify(shown) === JSON.stringify(before),
        );
        expect(yield* fieldValue(conversation(window, a).field)).toBe("half a mess");
        yield* click(sidebar(window), "a new one, half do Draft");
        yield* promise(() => newPage(window).field.waitFor());
        expect(yield* fieldValue(newPage(window).field)).toBe("a new one, half do");
        yield* settled(
          promise(() =>
            newPage(window).images.evaluateAll((images) =>
              images.map((image) => (image as HTMLImageElement).naturalWidth),
            ),
          ),
          ([width]) => width === 640,
        );
        yield* click(window.page.locator(".pico-spaces"), "Space 1");
        yield* shows(yield* shownIn(window), "second text");
        yield* Effect.sleep("1500 millis");
        expect(yield* page.loads).toBe(1);
        expect(yield* pagesIn(home.home)).toHaveLength(2);
        expect(yield* sessionsOf(home.home)).toHaveLength(2);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "loses no letter that its message field took while it opened the new page, and until then loads what is left of the old one",
    () =>
      Effect.gen(function* () {
        const { home, daemon } = yield* project(paletteOff);
        yield* daemon.stop;
        const later = (text: string) => ({
          ...panel("clock", {
            text,
            clicked: 'void import("./later.ts").then(({ later }) => later());',
          }),
          "src/later.ts": 'export const later = () => Reflect.set(globalThis, "later", true);\n',
        });
        yield* written(home.home, "clock", later("first text"));
        const first = yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* showTree(window);
        yield* openFromMenu(window, "me/clock/panel");
        const clock = yield* shownIn(window);
        yield* shows(clock, "first text");
        yield* openFromMenu(window, "Sessions");
        yield* open(window, a);
        const { field } = conversation(window, a);
        yield* promise(() => field.focus());
        // Every text the field had, in a store that outlives the page.
        yield* promise(() =>
          field.evaluate((element) =>
            element.addEventListener("input", () =>
              sessionStorage.setItem(
                "typed",
                [...element.children].map((line) => line.textContent).join("\n"),
              ),
            ),
          ),
        );
        yield* first.stop;
        yield* written(home.home, "clock", later("second text"));
        const page = yield* marked(window);
        const starting = yield* Effect.forkScoped(startDaemon(home));
        for (let n = 0; yield* page.stays; n = (n + 1) % 26)
          yield* promise(() =>
            window.page.keyboard.press(String.fromCodePoint(97 + n)).catch(() => {}),
          );
        yield* promise(() => conversation(window, a).field.waitFor());
        const typed = yield* promise(() =>
          window.page.evaluate(() => sessionStorage.getItem("typed") ?? ""),
        );
        expect(typed.length).toBeGreaterThan(100);
        expect((yield* fieldValue(conversation(window, a).field)).slice(0, typed.length)).toBe(
          typed,
        );
        expect(yield* page.loads).toBe(1);

        // The page waits up to 3 seconds for a write that hangs, and has not loaded later.ts yet.
        const slow = yield* marked(window);
        yield* promise(() =>
          window.page.evaluate(() => (globalThis as Page).hooks.delayWrites("forever")),
        );
        yield* newSpace(window);
        yield* click(window.page.locator(".pico-spaces"), "Space 1");
        const tree = panelWith(window, "Sessions");
        yield* openFromMenu(window, "me/clock/panel", undefined, tree);
        const old = yield* shownIn(window, tree);
        yield* shows(old, "second text");
        const files = () =>
          window.page.evaluate(() =>
            performance.getEntriesByType("resource").map(({ name }) => new URL(name).pathname),
          );
        const loaded = yield* promise(files);
        yield* written(home.home, "clock", later("third text"));
        yield* (yield* Fiber.join(starting)).stop;
        yield* startDaemon(home);
        yield* click(old, "Ask");
        yield* promise(() => window.page.waitForFunction(() => "later" in globalThis));
        const [chunk, ...more] = (yield* promise(files)).filter(
          (path) => path.includes("chunk-") && !loaded.includes(path),
        );
        expect([chunk?.split("/")[1], more]).toStrictEqual([loaded[0]?.split("/")[1], []]);
        expect(yield* slow.stays).toBe(true);
        yield* promise(() => window.page.waitForFunction(() => !("later" in globalThis)));
        // The layout with the tab in front is what could not be written.
        yield* openFromMenu(window, "me/clock/panel", undefined, panelWith(window, "Sessions"));
        yield* shows(yield* shownIn(window, panelWith(window, "Sessions")), "third text");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "waits without a page in a home whose pico never started, opens the page by itself once one is ready, and opens it again while pico is stopped",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* written(home.home, "clock", panel("clock"));
        const userData = yield* tempDir;
        const nowhere = `${home.dir}/nowhere`;
        const early = yield* launch(nowhere, yield* tempDir);
        yield* promise(() =>
          early.page.getByText(`pico has not started for ${nowhere}.`).waitFor({ timeout: 5_000 }),
        );
        const window = yield* launch(home.home, userData);
        yield* promise(() =>
          window.page
            .getByText(`Run usepico --home ${home.home} start in a terminal.`)
            .waitFor({ timeout: 5_000 }),
        );
        const daemon = yield* startDaemon(home);
        yield* connected(window);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, "me/clock/panel");
        yield* click(yield* shownIn(window), "Ask");
        yield* shows(yield* shownIn(window), "asked 1");
        yield* Effect.sleep("500 millis");
        yield* promise(() => window.app.close());
        yield* daemon.stop;
        const offline = yield* launch(home.home, userData);
        yield* disconnected(offline);
        yield* shows(yield* shownIn(offline), "clock works");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "shows every other tab beside plugins whose page halves never finish loading, names those in the + menu, and opens the page of the start that has them fixed",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(paletteOff);
        const never = {
          waits: { imports: "await new Promise(() => {});" },
          builds: { contributes: "replaces: Layer.effectDiscard(Effect.never)," },
        };
        yield* written(home.home, "clock", panel("clock"));
        for (const [name, code] of Object.entries(never))
          yield* written(home.home, name, panel(name, code));
        const daemon = yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* connected(window);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, "me/clock/panel");
        const clock = yield* shownIn(window);
        yield* click(clock, "Ask");
        yield* shows(clock, "asked 1");
        yield* click(window.page.locator(".pico-space-dock:not([hidden])"), "Open a tab");
        for (const name of Object.keys(never))
          yield* promise(() =>
            window.page
              .getByRole("menu")
              .getByText(`the ui module of me/${name} did not finish loading within 10s`)
              .waitFor({ timeout: 15_000 }),
          );
        yield* promise(() => window.page.getByRole("menuitem", { name: "Sessions" }).waitFor());
        yield* promise(() => window.page.keyboard.press("Escape"));
        yield* shows(clock, "asked 1");

        yield* daemon.stop;
        for (const name of Object.keys(never)) yield* written(home.home, name, panel(name));
        yield* startDaemon(home);
        yield* promise(() =>
          window.page.waitForFunction(() => "me/waits" in (Reflect.get(globalThis, "got") ?? {})),
        );
        for (const name of Object.keys(never)) {
          yield* openFromMenu(window, `me/${name}/panel`);
          yield* shows(yield* shownIn(window), `${name} works`);
        }
      }).pipe(Effect.scoped),
    240_000,
  );
});
