import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Page } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";
import { launch, pickSidebar, promise } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";
import { pins, rows } from "../test/row-plugins.ts";
import { standInForClipboard, copiedIn, treeOf } from "../test/session-menus.ts";
import { written } from "../test/user-plugins.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const ids = [1, 2, 3].map((n) => `01KDVDNA006WS0A7AS7VS1T4S${n}`) as [string, string, string];

const start = (plugins: ReadonlyArray<ReturnType<typeof rows>>, extra?: ReturnType<typeof pins>) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith();
    for (const [at, files] of plugins.entries()) yield* written(home.home, `rows${at}`, files);
    if (extra !== undefined) yield* written(home.home, "pins", extra);
    const { report } = yield* startDaemon(home);
    for (const line of report.split("\n"))
      if (line.startsWith("@me/")) expect(line).toMatch(/ on$/u);
    const script = yield* scriptOn(home.home);
    const { id: workspace } = (yield* script("pico/workspaces/create", {
      name: "harbor",
      projects: [home.dir],
    })) as { readonly id: string };
    for (const session of ids) {
      yield* script("pico/loop/create", { id: session, cwd: home.dir, model });
      yield* script("pico/workspaces/open", { workspace, session });
    }
    const window = yield* launch(home.home, yield* tempDir);
    yield* standInForClipboard(window);
    yield* pickSidebar(window, "Sessions");
    yield* promise(() => treeOf(window).locator("section").first().waitFor());
    return { window, script };
  });

const opened = (page: Page) => page.locator('section[aria-label^="Session "]');
const menuOpen = (page: Page) => page.getByRole("menu");

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the session rows of a plugin in the desktop window", (it) => {
  it.effect(
    "draws two lines and a button in each row, with a Pinned group on top, and the row's click, keys and menu work on every part of it while the button runs alone",
    () =>
      Effect.gen(function* () {
        const { window } = yield* start([rows("rows")], pins("pins"));
        const { page } = window;
        const tree = treeOf(window);

        const headings = yield* promise(() => tree.locator("section > div > h2").allInnerTexts());
        expect(headings).toStrictEqual(["Pinned", "harbor"]);
        const pinned = tree.locator("section").first().locator("li");
        expect(yield* promise(() => pinned.count())).toBe(2);
        expect(yield* promise(() => tree.locator("section").nth(1).locator("li").count())).toBe(1);

        const row = tree.locator("li").first();
        const [first, second, whole] = yield* promise(async () => [
          await row.locator("[data-line=title]").boundingBox(),
          await row.locator("[data-line=made]").boundingBox(),
          await row.boundingBox(),
        ]);
        expect(second?.y ?? 0).toBeGreaterThan((first?.y ?? 0) + (first?.height ?? 0) - 1);
        expect(first?.height).not.toBe(second?.height);
        expect(whole?.height).toBeGreaterThan(32);

        const sessionOf = (n: number) =>
          tree.locator("li").nth(n).locator("> div > button").first();
        const id = (n: number) =>
          promise(async () => (await sessionOf(n).getAttribute("title"))?.split("\n")[1] ?? "");
        const firstId = yield* id(0);

        // One control opens the session, named by its title, and the plugin's button is beside it.
        const openers = yield* promise(() =>
          tree.locator("li").getByRole("button", { name: "New session", exact: true }).count(),
        );
        expect(openers).toBe(3);
        expect(yield* promise(() => sessionOf(0).locator("button").count())).toBe(0);
        const copy = tree
          .locator("li")
          .first()
          .getByRole("button", { name: /^Copy ID of/u });
        expect(yield* promise(() => copy.count())).toBe(1);

        // A click on the text of the row, on a part that is not a control, opens the session in place.
        yield* promise(() =>
          tree.locator("li").first().locator("[data-line=made]").click({ force: true }),
        );
        yield* promise(() => opened(page).first().waitFor());
        expect(yield* promise(() => opened(page).count())).toBe(1);
        // Enter on the row's button, and Command+Enter beside.
        yield* promise(async () => {
          await sessionOf(1).focus();
          await page.keyboard.press("Enter");
        });
        yield* promise(async () => {
          await sessionOf(2).focus();
          await page.keyboard.press("ControlOrMeta+Enter");
        });
        yield* promise(() => opened(page).nth(1).waitFor());
        expect(yield* promise(() => opened(page).count())).toBe(2);

        // The plugin's button copies the id and neither a click nor Enter on it opens the session.
        const before = yield* promise(() => opened(page).count());
        yield* promise(() => copy.click());
        yield* promise(() =>
          page.waitForFunction(() => Reflect.get(globalThis, "copied") !== undefined),
        );
        expect(yield* copiedIn(window)).toBe(firstId);
        yield* promise(async () => {
          await copy.focus();
          await page.keyboard.press("Enter");
          await page.keyboard.press("ControlOrMeta+Enter");
        });
        yield* promise(() => page.waitForTimeout(300));
        expect(yield* promise(() => opened(page).count())).toBe(before);

        // Tab from the row's button reaches the plugin's button.
        yield* promise(async () => {
          await sessionOf(0).focus();
          await page.keyboard.press("Tab");
        });
        expect(yield* promise(() => page.evaluate(() => document.activeElement?.textContent))).toBe(
          "Copied",
        );

        // A right click on the text and on the button, and the Menu key on the row's button, open the menu.
        for (const target of [tree.locator("li").first().locator("[data-line=made]"), copy]) {
          yield* promise(async () => {
            await target.click({ button: "right", force: true });
            await menuOpen(page).waitFor();
          });
          expect(yield* promise(() => page.getByRole("menuitem").allInnerTexts())).toStrictEqual([
            "Open to the side",
            "Copy ID",
            "Archive",
          ]);
          yield* promise(async () => {
            await page.keyboard.press("Escape");
            await menuOpen(page).waitFor({ state: "hidden" });
          });
        }
        yield* promise(async () => {
          await sessionOf(1).focus();
          await page.keyboard.press("ContextMenu");
          await menuOpen(page).waitFor();
        });
        yield* promise(() => page.keyboard.press("Escape"));

        // A tap on the button, in touch emulation, runs it alone.
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        yield* promise(() =>
          cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }),
        );
        const count = yield* promise(() => opened(page).count());
        const point = yield* promise(async () => {
          const box = await copy.boundingBox();
          if (box === null) throw new Error("no box");
          return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        });
        const touch = (type: "touchStart" | "touchEnd") =>
          promise(() =>
            cdp.send("Input.dispatchTouchEvent", {
              type,
              touchPoints: type === "touchStart" ? [point] : [],
            }),
          );
        yield* promise(() => page.evaluate(() => Reflect.set(globalThis, "copied", undefined)));
        yield* touch("touchStart");
        yield* touch("touchEnd");
        yield* promise(() =>
          page.waitForFunction(() => Reflect.get(globalThis, "copied") !== undefined),
        );
        expect(yield* copiedIn(window)).toBe(firstId);
        expect(yield* promise(() => opened(page).count())).toBe(count);

        // A long press on it opens the row's menu and does not run it.
        yield* promise(() => page.evaluate(() => Reflect.set(globalThis, "copied", undefined)));
        yield* touch("touchStart");
        yield* promise(() => menuOpen(page).waitFor());
        yield* touch("touchEnd");
        yield* promise(() => page.waitForTimeout(400));
        expect(yield* copiedIn(window)).toBeUndefined();
        expect(yield* promise(() => opened(page).count())).toBe(count);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "falls back to pico's own row of the one session whose view throws at a later update, and the others keep the plugin's",
    () =>
      Effect.gen(function* () {
        const { window, script } = yield* start([rows("rows", "crash-later")]);
        const tree = treeOf(window);
        expect(yield* promise(() => tree.locator("[data-line=title]").count())).toBe(3);
        yield* script("pico/titles/set", { session: ids[1], title: "Boom" });
        yield* promise(() => tree.locator("[data-own]").waitFor());
        expect(yield* promise(() => tree.locator("[data-own]").allInnerTexts())).toStrictEqual([
          "Boom",
        ]);
        expect(yield* promise(() => tree.locator("[data-line=title]").count())).toBe(2);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "shows pico's own rows where the plugin's view throws, and where two plugins replace the row",
    () =>
      Effect.gen(function* () {
        for (const files of [[rows("rows", "crash")], [rows("rows"), rows("other")]]) {
          const { window } = yield* start(files);
          const tree = treeOf(window);
          expect(yield* promise(() => tree.locator("li").count())).toBe(3);
          expect(yield* promise(() => tree.locator("[data-line]").count())).toBe(0);
          expect(yield* promise(() => tree.locator("[data-own]").count())).toBe(3);
          expect(
            yield* promise(() =>
              tree
                .locator("li")
                .first()
                .boundingBox()
                .then((b) => b?.height),
            ),
          ).toBe(32);
        }
      }).pipe(Effect.scoped),
    240_000,
  );
});
