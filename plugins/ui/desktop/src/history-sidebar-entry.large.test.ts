import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, shownOnLinux } from "../test/electron.ts";
import { boxOf, entryOf, homeWithSessions, openSidebar } from "../test/history-entry.ts";
import { openHistory, tabTitles } from "../test/history-page-window.ts";
import { historyOf } from "../test/history-page-home.ts";
import { press } from "../test/keys-home.ts";
import {
  newSpace,
  openFromMenu,
  pickSidebar,
  panels,
  promise,
  resize,
  settled,
  sidebar,
  spaces,
  tabIn,
} from "../test/layout-window.ts";
import { panelWith } from "../test/panel-with.ts";
import { FirstParty } from "../test/pico.ts";
import { treeOf } from "../test/session-menus.ts";
import { openerOf, openersIn, rowOf } from "../test/session-tree.ts";
import { panel } from "../test/user-plugins.ts";

const historyTabs = (window: Parameters<typeof tabTitles>[0]) =>
  Effect.map(tabTitles(window), (titles) => titles.filter((title) => title.includes("History")));

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the History entry of the Sessions sidebar", (it) => {
  it.effect(
    "stays at the bottom while 40 sessions scroll clear of it, opens one History tab with the search field focused, and shows that tab again where it is open",
    () =>
      Effect.gen(function* () {
        const { home, ids } = yield* homeWithSessions(40);
        const window = yield* openSidebar(home.home);
        const { page } = window;
        const entry = entryOf(window);
        yield* promise(() => entry.waitFor());
        const rows = openersIn(treeOf(window));
        const more = treeOf(window).getByRole("button", { name: "Show 35 more" });
        yield* promise(() => more.waitFor());
        yield* promise(() => more.click());
        yield* settled(
          promise(() =>
            rows.evaluateAll(
              (all) => new Set(all.map((row) => row.getAttribute("data-session"))).size,
            ),
          ),
          (count) => count === 40,
        );
        const before = yield* boxOf(entry);
        const height = yield* promise(() => page.evaluate(() => innerHeight));
        expect(before.y + before.height).toBeLessThanOrEqual(height);
        expect(before.y + before.height).toBeGreaterThanOrEqual(height - 16);
        const oldest = rowOf(treeOf(window), ids[0] ?? "");
        const scrolled = yield* promise(() =>
          openerOf(treeOf(window), ids[0] ?? "").evaluate((button) => {
            let scroller: HTMLElement | null = button.parentElement;
            while (scroller !== null && scroller.scrollHeight <= scroller.clientHeight)
              scroller = scroller.parentElement;
            if (scroller !== null) scroller.scrollTop = scroller.scrollHeight;
            return scroller !== null;
          }),
        );
        expect(scrolled).toBe(true);
        expect(yield* boxOf(entry)).toStrictEqual(before);
        const tail = yield* boxOf(oldest);
        expect(tail.y + tail.height).toBeLessThanOrEqual(before.y);

        yield* promise(() => openerOf(treeOf(window), ids.at(-1) ?? "").click());
        yield* settled(panels(window), (shown) => shown[0]?.[0]?.startsWith("Session") === true);
        const named = (tabs: ReadonlyArray<string> = []) =>
          tabs.map((tab) => tab.replace(/ \*$/u, ""));
        const tabsBefore = named((yield* panels(window))[0]);
        yield* promise(() => entry.click());
        yield* promise(() => historyOf(window).waitFor());
        yield* settled(historyTabs(window), (tabs) => tabs.length === 1);
        expect(
          yield* promise(() =>
            page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
          ),
        ).toBe("Search sessions");
        const tabsAfter = named((yield* panels(window))[0]);
        expect(tabsAfter).toHaveLength(tabsBefore.length + 1);
        for (const title of tabsBefore) expect(tabsAfter).toContain(title);

        yield* promise(() => tabIn(window, "Session 40").click());
        yield* promise(() => entry.click());
        yield* settled(
          promise(() => historyOf(window).isVisible()),
          (shown) => shown,
        );
        expect(yield* historyTabs(window)).toHaveLength(1);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "opens beside at Mod+click, nothing at Control+click on a Mac, and by keyboard is reached with Tab after the list, named History, and opened by Enter and Space with a focus ring",
    () =>
      Effect.gen(function* () {
        const { home, ids } = yield* homeWithSessions(3);
        const window = yield* openSidebar(home.home);
        const { page } = window;
        const entry = entryOf(window);
        yield* promise(() => entry.waitFor());
        yield* promise(() => openerOf(treeOf(window), ids.at(-1) ?? "").click());
        yield* settled(panels(window), (shown) => shown[0]?.length === 1);
        const mac = process.platform === "darwin";
        yield* promise(() => entry.click({ modifiers: ["Control"] }));
        yield* promise(() => page.waitForTimeout(500));
        expect(yield* historyTabs(window)).toHaveLength(mac ? 0 : 1);
        if (!mac) {
          yield* settled(panels(window), (shown) => shown.length === 2);
        } else {
          yield* promise(() => entry.click({ modifiers: ["Meta"] }));
          yield* promise(() => historyOf(window).waitFor());
          yield* settled(panels(window), (shown) => shown.length === 2);
        }
        const tab = page.locator(".dv-tab", { hasText: "History" });
        yield* promise(() => tab.getByRole("button", { name: /^Close/u }).click());
        yield* settled(historyTabs(window), (tabs) => tabs.length === 0);

        yield* promise(() =>
          rowOf(treeOf(window), ids[0] ?? "")
            .getByRole("button", { name: /^Archive/u })
            .focus(),
        );
        yield* press(window, "Tab");
        const focused = yield* promise(() =>
          page.evaluate(() => {
            const active = document.activeElement as HTMLElement | null;
            return {
              name: active?.textContent ?? "",
              visible: active?.matches(":focus-visible") === true,
              outline: active === null ? "" : getComputedStyle(active).outlineStyle,
            };
          }),
        );
        expect(focused).toStrictEqual({ name: "History", visible: true, outline: "solid" });
        yield* press(window, "Enter");
        yield* promise(() => historyOf(window).waitFor());
        yield* promise(() => tab.getByRole("button", { name: /^Close/u }).click());
        yield* settled(historyTabs(window), (tabs) => tabs.length === 0);
        yield* promise(() => entry.focus());
        yield* press(window, "Space");
        yield* promise(() => historyOf(window).waitFor());
        expect(yield* historyTabs(window)).toHaveLength(1);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "goes when pico/history-ui is turned off and returns when it is turned on, and History still opens from Mod+K while pico/workspaces-ui is off",
    () =>
      Effect.gen(function* () {
        const { home, restartWith } = yield* homeWithSessions(3);
        const window = yield* openSidebar(home.home);
        const { page } = window;
        const entry = entryOf(window);
        yield* promise(() => entry.waitFor());
        const pageEntries = treeOf(window).getByTestId("workspaces-ui/page-entry");
        expect(yield* promise(() => pageEntries.count())).toBeGreaterThan(0);
        yield* restartWith('[plugins."@usepico/history-ui"]\nenabled = false\n');
        yield* settled(
          promise(() => treeOf(window).getByRole("button", { name: "History" }).count()),
          (count) => count === 0,
          "30 seconds",
        );
        expect(yield* promise(() => pageEntries.count())).toBe(0);
        yield* restartWith("");
        yield* settled(
          promise(() => entry.count()),
          (count) => count === 1,
          "30 seconds",
        );
        yield* restartWith('[plugins."@usepico/workspaces-ui"]\nenabled = false\n');
        yield* settled(
          promise(() => treeOf(window).count()),
          (count) => count === 0,
          "30 seconds",
        );
        yield* settled(panels(window), (shown) => shown.length === 1, "30 seconds");
        yield* promise(() => page.waitForTimeout(2000));
        yield* openHistory(window);
        expect(yield* historyTabs(window)).toHaveLength(1);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "shows Archived with Undo above the entry without moving it, and shows and opens the entry while the list says Loading… with pico away",
    () =>
      Effect.gen(function* () {
        const { home, ids, stop } = yield* homeWithSessions(3);
        const window = yield* openSidebar(home.home);
        const { page } = window;
        const entry = entryOf(window);
        yield* promise(() => entry.waitFor());
        const before = yield* boxOf(entry);
        yield* promise(() => rowOf(treeOf(window), ids[0] ?? "").click({ button: "right" }));
        yield* promise(() => page.getByRole("menuitem", { name: "Archive" }).click());
        const status = treeOf(window).locator("[role=status]");
        yield* settled(
          promise(() => status.innerText()),
          (text) => text.startsWith("Archived"),
        );
        expect(yield* boxOf(entry)).toStrictEqual(before);
        const note = yield* promise(() => status.boundingBox());
        expect(note === null ? Number.NaN : note.y + note.height).toBeLessThanOrEqual(before.y);
        yield* promise(() => treeOf(window).getByRole("button", { name: "Undo" }).click());
        yield* settled(
          promise(() => status.innerText()),
          (text) => text === "",
        );
        expect(yield* boxOf(entry)).toStrictEqual(before);

        yield* stop;
        const away = yield* openSidebar(home.home);
        yield* promise(() => treeOf(away).getByText("Loading…").waitFor());
        yield* promise(() => entryOf(away).click());
        yield* promise(() => historyOf(away).waitFor());
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "lists a plugin's entry beside History in the order of the hook, opens its tab, and skips a handler that throws, lists a Feature twice or adds another plugin's Feature, with a warning that names its plugin",
    () =>
      Effect.gen(function* () {
        const hook = (name: string, body: string) =>
          panel(name, {
            imports: 'import { WorkspacesUi } from "@usepico/workspaces-ui/api";',
            contributes: `hooks: [WorkspacesUi.hooks.pages.on("extend", (all) => { ${body} })],`,
          });
        const { home } = yield* homeWithSessions(3, {
          plugins: {
            notes: hook("notes", 'return [...all, { feature: "me/notes/panel", icon: "clock" }];'),
            thrower: hook("thrower", 'throw new Error("no pages");'),
            twice: hook(
              "twice",
              'return [...all, { feature: "me/twice/panel", icon: "x" }, { feature: "me/twice/panel", icon: "x" }];',
            ),
            other: hook("other", 'return [...all, { feature: "me/notes/panel", icon: "x" }];'),
          },
        });
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        const warnings: Array<string> = [];
        window.page.on("console", (message) => warnings.push(message.text()));
        yield* shownOnLinux(window);
        yield* pickSidebar(window, "Sessions");
        const entries = () =>
          promise(() => treeOf(window).getByTestId("workspaces-ui/page-entry").allInnerTexts());
        yield* settled(entries(), (names) => names.length === 2, "30 seconds");
        const names = yield* entries();
        expect(names).toStrictEqual(["me/notes/panel", "History"]);
        yield* promise(() =>
          treeOf(window).getByRole("button", { name: "me/notes/panel" }).click(),
        );
        yield* settled(
          panels(window),
          (shown) => shown[0]?.some((tab) => tab.startsWith("me/notes/panel")) === true,
        );
        for (const plugin of ["me/thrower", "me/twice", "me/other"])
          expect(warnings.some((text) => text.includes(plugin) && text.includes("pages"))).toBe(
            true,
          );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "fits a 390 px wide window with a coarse pointer, with an entry at least 44 px tall",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithSessions(3);
        const window = yield* openSidebar(home.home);
        const { page } = window;
        yield* promise(() => entryOf(window).waitFor());
        yield* resize(window, 390, 800);
        yield* promise(() => page.waitForFunction(() => innerWidth === 390));
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        yield* promise(() =>
          cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }),
        );
        const entry = entryOf(window);
        yield* settled(boxOf(entry), (box) => box.height >= 44);
        const box = yield* boxOf(entry);
        const tree = yield* promise(() =>
          treeOf(window).evaluate((nav) => ({
            overflow: nav.scrollWidth > nav.clientWidth,
            right: nav.getBoundingClientRect().right,
          })),
        );
        expect(tree.overflow).toBe(false);
        expect(box.x + box.width).toBeLessThanOrEqual(tree.right);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "shows the History tab, active, where it is open in another Panel or another Space, and opens no second one",
    () =>
      Effect.gen(function* () {
        const { home, ids } = yield* homeWithSessions(3);
        const window = yield* openSidebar(home.home);
        const { page } = window;
        const entry = sidebar(window).getByRole("button", { name: "History", exact: true });
        yield* promise(() => entry.waitFor());
        yield* promise(() => openerOf(treeOf(window), ids.at(-1) ?? "").click());
        yield* settled(panels(window), (shown) => shown[0]?.length === 1);
        const modifier = process.platform === "darwin" ? "Meta" : "Control";
        yield* promise(() => entry.click({ modifiers: [modifier] }));
        yield* settled(panels(window), (shown) => shown.length === 2);
        expect((yield* panels(window))[1]).toStrictEqual(["History *"]);

        yield* openFromMenu(window, "Sessions", undefined, panelWith(window, "History"));
        yield* settled(panels(window), (shown) => shown[1]?.length === 2);
        expect(yield* panels(window)).toStrictEqual([["Session 03 *"], ["History", "Sessions *"]]);
        yield* promise(() => entry.click());
        yield* settled(panels(window), (shown) => shown[1]?.[0] === "History *");
        yield* promise(() => historyOf(window).waitFor());
        expect(yield* panels(window)).toStrictEqual([["Session 03 *"], ["History *", "Sessions"]]);

        yield* promise(() => tabIn(window, "Sessions").click());
        yield* settled(panels(window), (shown) => shown[1]?.[1] === "Sessions *");
        yield* newSpace(window);
        yield* settled(spaces(window), (titles) => titles[1] === "Space 2 *");
        expect(
          (yield* panels(window)).flat().filter((tab) => tab.startsWith("History")),
        ).toStrictEqual([]);
        expect(yield* historyTabs(window)).toHaveLength(1);
        yield* promise(() => entry.click());
        yield* settled(spaces(window), (titles) => titles[0] === "Space 1 *");
        yield* promise(() => historyOf(window).waitFor());
        expect(yield* panels(window)).toStrictEqual([["Session 03 *"], ["History *", "Sessions"]]);
        yield* promise(() => page.getByRole("button", { name: "Space 2", exact: true }).click());
        yield* settled(spaces(window), (titles) => titles[1] === "Space 2 *");
        expect(
          (yield* panels(window)).flat().filter((tab) => tab.startsWith("History")),
        ).toStrictEqual([]);
        expect(yield* historyTabs(window)).toHaveLength(1);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "cuts the title of a page that is longer than the sidebar to one line that ends in an ellipsis, with the whole title in its tooltip",
    () =>
      Effect.gen(function* () {
        const long = "a-notebook-for-the-long-minutes-of-every-weekly-meeting-and-follow-ups";
        const { home } = yield* homeWithSessions(3, {
          plugins: {
            [long]: panel(long, {
              imports: 'import { WorkspacesUi } from "@usepico/workspaces-ui/api";',
              contributes: `hooks: [WorkspacesUi.hooks.pages.on("extend", (all) => [...all, { feature: "me/${long}/panel", icon: "clock" }])],`,
            }),
          },
        });
        const window = yield* openSidebar(home.home);
        const title = `me/${long}/panel`;
        const longer = treeOf(window).locator(`button[title="${title}"]`);
        yield* promise(() => longer.waitFor());
        const read = promise(() =>
          longer.evaluate((button) => {
            const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
            let name: HTMLElement = button as HTMLElement;
            for (let node = walker.nextNode(); node !== null; node = walker.nextNode())
              if (node.textContent?.trim() !== "" && node.parentElement !== null)
                name = node.parentElement;
            return {
              wraps: button.scrollHeight > button.clientHeight,
              cut: name.scrollWidth > name.clientWidth,
              ellipsis: getComputedStyle(name).textOverflow,
            };
          }),
        );
        expect(yield* read).toStrictEqual({ wraps: false, cut: true, ellipsis: "ellipsis" });
        const above = yield* boxOf(longer);
        const below = yield* boxOf(entryOf(window));
        expect(above.height).toBe(32);
        expect(above.y + above.height).toBeLessThanOrEqual(below.y);
        const height = yield* promise(() => window.page.evaluate(() => innerHeight));
        expect(below.y + below.height).toBeLessThanOrEqual(height);
      }).pipe(Effect.scoped),
    300_000,
  );
});
