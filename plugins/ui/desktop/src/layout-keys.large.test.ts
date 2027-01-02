import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import {
  groupsIn,
  homeWithAutomations,
  focused,
  keysButton,
  keysList,
  launchWithKeys,
  message,
  mod,
  noticeTexts,
  openTab,
  plus,
  press,
  pressToClose,
  show,
  tabHeader,
  writtenHere,
} from "../test/keys-home.ts";
import {
  fieldValue,
  launch,
  newSpace,
  openFromMenu,
  panels,
  promise,
  sessionRow,
  settled,
  sidebarToggle,
  spaces,
  tabIn,
} from "../test/layout-window.ts";
import { panelWithout } from "../test/panel-with.ts";
import { flat, menuOf, defaultMenu } from "../test/menu-of.ts";
import { FirstParty, paletteOff, picoHomeWith } from "../test/pico.ts";

// Starts waiting for the window to close now, and answers an Effect that ends once it has.
const closed = (window: Window) => {
  const done = window.page.waitForEvent("close", { timeout: 15_000 });
  return Effect.promise(() => done);
};

// A press that a layout of its own types: the character and the physical key it was typed on.
const typed = ({ page }: Window, key: string, code: string, shift = false) =>
  promise(() =>
    page.evaluate(
      ([character, physical, shifted]) => {
        const mac = navigator.platform.startsWith("Mac");
        const event = new KeyboardEvent("keydown", {
          key: character,
          code: physical,
          ctrlKey: !mac,
          metaKey: mac,
          shiftKey: shifted,
          bubbles: true,
          cancelable: true,
        });
        document.body.dispatchEvent(event);
        return event.defaultPrevented;
      },
      [key, code, shift] as const,
    ),
  );

// Clicks the first item with the label or accelerator given.
const clickMenuItem = ({ app }: Window, label: string) =>
  promise(() =>
    app.evaluate(({ BrowserWindow, Menu }, wanted) => {
      const find = (menu: Electron.Menu): Electron.MenuItem | undefined => {
        for (const item of menu.items) {
          if (item.label === wanted || String(item.accelerator) === wanted) return item;
          const inside = item.submenu ? find(item.submenu) : undefined;
          if (inside !== undefined) return inside;
        }
        return undefined;
      };
      const window = BrowserWindow.getAllWindows()[0];
      const menu = Menu.getApplicationMenu();
      const item = menu === null ? undefined : find(menu);
      if (item === undefined || window === undefined) throw new Error("no such menu item");
      item.click({} as Electron.KeyboardEvent, window, window.webContents);
    }, label),
  );

const grey = (rows: ReturnType<typeof flat>) =>
  rows.map((row) => ({
    ...row,
    label: row.label.replace(/@usepico\/ui-desktop|menu-probe/u, "App"),
  }));

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the layout's keys in the desktop window", (it) => {
  it.effect(
    "close the tab shown, then an empty Panel, then a Space, then the window, one for each press, reopen a tab by key, and show a tab by its number",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations();
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        for (const entry of ["Automations", "Settings", "New session"])
          yield* openTab(window, entry);
        yield* settled(
          promise(() => message(window).isVisible()),
          (is) => is,
        );
        yield* promise(() => message(window).focus());
        expect(yield* show(window)).toBe("Automations, Settings, New session *");

        // Nothing has closed yet: Mod+Shift+T changes nothing and says nothing.
        yield* press(window, mod("Shift+t"));
        yield* promise(() => page.waitForTimeout(500));
        expect(yield* show(window)).toBe("Automations, Settings, New session *");
        expect((yield* noticeTexts(window)).join("")).toBe("");
        expect(yield* promise(() => page.locator(".pico-notice").isVisible())).toBe(false);

        // The focus is in the composer of the tab that closes.
        yield* press(window, mod("w"));
        yield* settled(panels(window), (shown) => shown.length === 1 && shown[0]?.length === 2);
        expect(yield* panels(window)).toStrictEqual([["Automations", "Settings *"]]);
        // The tab that shows has the focus, so keys work, and the next key goes where it should.
        yield* settled(focused(window), (is) => is === "div Settings");
        yield* press(window, mod("Shift+t"));
        yield* settled(panels(window), (shown) => shown[0]?.length === 3);
        yield* settled(show(window), (tabs) => tabs === "Automations, Settings, New session *");
        yield* settled(focused(window), (is) => is?.startsWith("textbox Message") === true);

        // Mod+1 to Mod+9 show a tab, and a number with no tab leaves everything as it was.
        yield* press(window, mod("1"));
        yield* settled(panels(window), (shown) => shown[0]?.[0] === "Automations *");
        yield* press(window, mod("2"));
        yield* settled(panels(window), (shown) => shown[0]?.[1] === "Settings *");
        yield* press(window, mod("9"));
        yield* settled(panels(window), (shown) => shown[0]?.[2] === "New session *");
        yield* settled(focused(window), (is) => is?.startsWith("textbox Message") === true);
        yield* promise(() => page.keyboard.type("harbor"));
        expect(yield* fieldValue(message(window))).toBe("harbor");
        yield* press(window, mod("5"));
        yield* promise(() => page.waitForTimeout(200));
        expect(yield* panels(window)).toStrictEqual([["Automations", "Settings", "harbor *"]]);
        expect(yield* focused(window)).toMatch(/^textbox Message/u);

        // Holding the key down closes one tab.
        yield* promise(async () => {
          await page.keyboard.down(process.platform === "darwin" ? "Meta" : "Control");
          for (let n = 0; n < 4; n++) await page.keyboard.down("w");
          await page.keyboard.up("w");
          await page.keyboard.up(process.platform === "darwin" ? "Meta" : "Control");
        });
        yield* settled(panels(window), (shown) => shown[0]?.length === 2);
        yield* promise(() => page.waitForTimeout(300));
        expect(yield* panels(window)).toStrictEqual([["Automations", "Settings *"]]);

        // An empty Panel beside another closes first, then an empty Space, then the window.
        yield* promise(async () => {
          await tabHeader(window, "Settings").click({ button: "right" });
          await page.getByRole("menuitem", { name: "Split right" }).click();
        });
        yield* settled(panels(window), (shown) => shown.length === 2);
        yield* press(window, mod("w"));
        yield* settled(panels(window), (shown) => shown.some((tabs) => tabs.length === 0));
        yield* press(window, mod("w"));
        yield* settled(panels(window), (shown) => shown.length === 1);
        expect(yield* panels(window)).toStrictEqual([["Automations *"]]);
        yield* press(window, mod("w"));
        yield* settled(panels(window), (shown) => shown[0]?.length === 0);
        yield* newSpace(window);
        yield* settled(spaces(window), (titles) => titles.length === 2);
        yield* press(window, mod("w"));
        yield* settled(spaces(window), (titles) => titles.length === 1);
        yield* promise(() => page.getByRole("button", { name: "Reopen", exact: true }).waitFor());
        expect(yield* spaces(window)).toStrictEqual(["Space 1 *"]);
        const gone = closed(window);
        yield* pressToClose(window, mod("w"));
        yield* gone;
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "bring back a blank New session tab closed an instant before, with its draft",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations();
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        for (const entry of ["Automations", "New session"]) yield* openTab(window, entry);
        yield* settled(
          promise(() => message(window).isVisible()),
          (is) => is,
        );
        for (let n = 0; n < 5; n++) {
          yield* press(window, mod("w"));
          // A key runs after its press returns, so reading before this sees the tab that is about to close.
          yield* settled(
            panels(window),
            (shown) => JSON.stringify(shown) === JSON.stringify([["Automations *"]]),
          );
          yield* press(window, mod("Shift+t"));
          yield* settled(
            panels(window),
            (shown) => JSON.stringify(shown) === JSON.stringify([["Automations", "New session *"]]),
          );
          expect(yield* panels(window)).toStrictEqual([["Automations", "New session *"]]);
        }
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "leave Command+W out of the menu, which is otherwise Electron's own, and close the window from its Shift+Command+W item once, also with a dialog open and the page that waits",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations();
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        const ours = grey(flat(yield* promise(() => menuOf(window.app))));
        const theirs = grey(flat(yield* defaultMenu));
        // The zoom, reload and developer tools items act on the page on screen, whichever page has the focus, so they
        // have no role and the same label.
        const acting = [
          "zoomin",
          "zoomout",
          "resetzoom",
          "reload",
          "forcereload",
          "toggledevtools",
        ];
        const different = ours.filter(
          (row, n) =>
            JSON.stringify(row) !== JSON.stringify(theirs[n]) &&
            !(
              row.role === null &&
              acting.includes(String(theirs[n]?.role)) &&
              row.label === theirs[n]?.label
            ),
        );
        expect(ours).toHaveLength(theirs.length);
        // The close item is in File on macOS and in Window elsewhere, and says Close there.
        expect(different).toStrictEqual([
          {
            at: expect.stringMatching(/^\d+:(filemenu\/0:Close Window|windowmenu\/\d+:Close)$/u),
            role: null,
            label: expect.stringMatching(/^Close( Window)?$/u),
            accelerator: "CmdOrCtrl+Shift+W",
          },
        ]);
        expect(theirs.find(({ role }) => role === "close")?.accelerator).toBe("CommandOrControl+W");
        expect(ours.map(({ accelerator }) => accelerator)).not.toContain("CommandOrControl+W");

        // A dialog is open: Mod+W does nothing, and the menu item closes the window.
        yield* press(window, mod("/"));
        yield* promise(() => keysList(window).waitFor());
        yield* press(window, mod("w"));
        yield* promise(() => window.page.waitForTimeout(300));
        expect(yield* promise(() => keysList(window).isVisible())).toBe(true);
        const gone = closed(window);
        yield* clickMenuItem(window, "CmdOrCtrl+Shift+W");
        yield* gone;
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "keep what the other items of the menu do",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations();
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: { ...envWith(yield* tempDir), PICO_TEST_PROBE_MENU: "1" },
        });
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* clickMenuItem(window, "Probe click");
        expect(yield* window.opened).toStrictEqual(["https://probe.example/"]);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "close the window once on a Mod+Shift+W that the menu answers too, and bring back its Spaces, tabs and unsent draft",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations();
        const userData = yield* tempDir;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const window = yield* launchWithKeys(home.home, userData);
            yield* settled(panels(window), (shown) => shown.length === 1);
            yield* openTab(window, "Automations");
            yield* openTab(window, "New session");
            yield* newSpace(window);
            yield* settled(spaces(window), (titles) => titles.length === 2);
            yield* promise(() =>
              window.page.getByRole("button", { name: "Space 1", exact: true }).click(),
            );
            yield* settled(
              promise(() => message(window).isVisible()),
              (is) => is,
            );
            yield* promise(() => message(window).fill("unsent harbor note"));
            yield* promise(() => window.page.waitForTimeout(500));
            const gone = closed(window);
            yield* pressToClose(window, mod("Shift+w"));
            yield* clickMenuItem(window, "CmdOrCtrl+Shift+W").pipe(Effect.ignoreCause);
            yield* gone;
          }),
        );
        const window = yield* launchWithKeys(home.home, userData);
        yield* settled(spaces(window), (titles) => titles.length === 2);
        expect(yield* spaces(window)).toStrictEqual(["Space 1 *", "Space 2"]);
        expect(yield* show(window)).toBe("Automations, unsent harbor note *");
        yield* settled(fieldValue(message(window)), (text) => text === "unsent harbor note");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "close the window from the menu while the page waits for pico, and keep Mod+W from closing it with pico/keys-ui off",
    () =>
      Effect.gen(function* () {
        const idle = yield* picoHomeWith();
        const waiting = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", idle.home],
          env: envWith(yield* tempDir),
        });
        yield* promise(() => waiting.page.getByText("pico has not started").waitFor());
        yield* press(waiting, mod("Shift+w"));
        const gone = closed(waiting);
        yield* clickMenuItem(waiting, "CmdOrCtrl+Shift+W");
        yield* gone;

        const off = yield* homeWithAutomations('[plugins."@usepico/keys-ui"]\nenabled = false\n');
        const window = yield* launch(off.home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* press(window, mod("w"));
        yield* promise(() => window.page.waitForTimeout(500));
        expect(window.page.isClosed()).toBe(false);
        const shut = closed(window);
        yield* clickMenuItem(window, "CmdOrCtrl+Shift+W");
        yield* shut;
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "open the Panel's menu on Mod+T at its + button without a second menu, return the focus on Escape, name keys in tooltips, take a French digit key, and leave the dialog and a Space's name typed alone",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations(paletteOff);
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        const openMenus = promise(() =>
          page.getByTestId("ui-page/menu").evaluate((menu) => menu.matches(":popover-open")),
        );
        const chip = page.getByRole("button", { name: "Space 1", exact: true });
        // The keys do nothing until the list of shortcuts, which a closed dialog holds, has its rows.
        yield* settled(
          promise(() => page.locator("dialog[aria-labelledby] li").count()),
          (rows) => rows > 0,
        );
        yield* promise(() => chip.focus());
        yield* press(window, mod("t"));
        yield* settled(openMenus, (is) => is);
        // A plugin whose page code is still loading adds its entry to the open menu later.
        yield* settled(
          promise(() =>
            page.getByTestId("ui-page/menu").locator("button", { hasText: "Automations" }).count(),
          ),
          (entries) => entries > 0,
        );
        const [menu, button] = yield* promise(() =>
          Promise.all([page.getByTestId("ui-page/menu").boundingBox(), plus(window).boundingBox()]),
        );
        expect(Math.abs((menu?.x ?? 0) - (button?.x ?? 99))).toBeLessThan(8);
        expect(menu?.y ?? 0).toBeGreaterThanOrEqual((button?.y ?? 0) + (button?.height ?? 0));
        expect(yield* promise(() => page.locator('[role="menu"]').count())).toBe(1);
        yield* press(window, "ArrowDown");
        expect(yield* focused(window)).toBe("button");
        const second = yield* promise(() =>
          page.evaluate(() => document.activeElement?.textContent ?? ""),
        );
        expect(second).toBe("Automations");
        yield* press(window, mod("t"));
        yield* promise(() => page.waitForTimeout(300));
        expect(yield* openMenus).toBe(true);
        expect(yield* promise(() => page.locator('[role="menu"]').count())).toBe(1);
        yield* press(window, "Escape");
        yield* settled(openMenus, (is) => !is);
        yield* settled(
          promise(() => chip.evaluate((el) => el === document.activeElement)),
          (is) => is,
        );

        yield* promise(() => plus(window).hover());
        const titles = yield* promise(async () => {
          await sidebarToggle(window).hover();
          await keysButton(window).hover();
          return Promise.all(
            [plus(window), sidebarToggle(window), keysButton(window)].map((each) =>
              each.getAttribute("title"),
            ),
          );
        });
        const key = (rest: string) => (process.platform === "darwin" ? `⌘${rest}` : `Ctrl+${rest}`);
        expect(titles).toStrictEqual([
          `Open a tab (${key("T")})`,
          `Toggle sidebar (${key("B")})`,
          `Keyboard shortcuts (${key("/")})`,
        ]);

        // French: the physical 1 key types &. Shift makes it a 1 there and a ! on a US layout.
        yield* openTab(window, "Automations");
        yield* openTab(window, "Settings");
        expect(yield* typed(window, "&", "Digit1")).toBe(true);
        yield* settled(panels(window), (shown) => shown[0]?.[0] === "Automations *");
        expect(yield* typed(window, "!", "Digit2", true)).toBe(false);
        // Russian Mod+/ and German Mod+- are left to the browser.
        expect(yield* typed(window, ".", "Slash")).toBe(false);
        expect(yield* typed(window, "-", "Slash")).toBe(false);
        expect(yield* panels(window)).toStrictEqual([["Automations *", "Settings"]]);

        // A dialog holds the keys.
        yield* press(window, mod("/"));
        yield* promise(() => keysList(window).waitFor());
        const rows = yield* groupsIn(window);
        yield* press(window, mod("1"));
        yield* press(window, mod("w"));
        yield* promise(() => page.waitForTimeout(300));
        expect(yield* panels(window)).toStrictEqual([["Automations *", "Settings"]]);
        expect(rows[0]).toStrictEqual(
          [
            "Everywhere",
            "Close tabCtrl+W",
            "Close windowCtrl+Shift+W",
            "Open a tabCtrl+T",
            "Go to tabCtrl+1…9",
            "Reopen closedCtrl+Shift+T",
            "Toggle sidebarCtrl+B",
            "Keyboard shortcutsCtrl+/",
            "Next recent tabCtrl+Tab",
            "Previous recent tabCtrl+Shift+Tab",
            "Focus message fieldCtrl+L",
            "Open settingsCtrl+,",
          ].map((row) => writtenHere(row)),
        );
        yield* press(window, "Escape");

        // The name typed for a Space that closes is kept for its notice and its reopening.
        yield* newSpace(window);
        yield* settled(spaces(window), (shown) => shown.length === 2);
        yield* promise(() => page.getByRole("button", { name: "Space 2", exact: true }).dblclick());
        yield* promise(() => page.keyboard.type("dock"));
        yield* press(window, mod("w"));
        yield* settled(spaces(window), (shown) => shown.length === 1);
        yield* promise(() => page.getByText("Closed dock", { exact: true }).waitFor());
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "keep a Space's name typed when the window closes from the menu",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations();
        const userData = yield* tempDir;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const window = yield* launchWithKeys(home.home, userData);
            yield* settled(spaces(window), (titles) => titles.length === 1);
            yield* promise(() =>
              window.page.getByRole("button", { name: "Space 1", exact: true }).dblclick(),
            );
            yield* promise(() => window.page.keyboard.type("dock"));
            const gone = closed(window);
            yield* clickMenuItem(window, "CmdOrCtrl+Shift+W");
            yield* gone;
          }),
        );
        const window = yield* launchWithKeys(home.home, userData);
        yield* settled(spaces(window), (titles) => titles.length === 1);
        expect(yield* spaces(window)).toStrictEqual(["dock *"]);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "put the focus on a conversation and a todo list as a click does, and keep it in the message field of the tab a key names while it is shown",
    () =>
      Effect.gen(function* () {
        const { home, script, workspace } = yield* homeWithAutomations(
          '[plugins."@acme/todo"]\nenabled = true\n',
        );
        const session = "01KDVDNA006WS0A7AS7VS1T4S1";
        yield* script("pico/loop/create", {
          id: session,
          cwd: `${home.dir}/harbor`,
          model: { provider: "anthropic", model: "claude-fable-5" },
        });
        yield* script("pico/workspaces/open", { workspace: workspace ?? "", session });
        // #721: under CPU load the caret stays before the draft. It failed in CI only in a shown
        // window; remove `hidden` with the fix.
        const window = yield* launchWithKeys(home.home, yield* tempDir, { hidden: true });
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openTab(window, "Sessions");
        yield* promise(() => sessionRow(window, session).click());
        yield* settled(panels(window), (shown) => shown.length === 2);
        yield* openFromMenu(window, "acme/todo/list", undefined, panelWithout(window, "Sessions"));
        yield* settled(
          panels(window),
          (shown) =>
            shown[1]?.length === 2 && shown[1].every((title) => !title.startsWith("Loading")),
          "30 seconds",
        );
        const conversation = tabIn(window, "New session");
        const todo = tabIn(window, "acme/todo/list");
        // A hidden window on Linux draws a frame a second, and dockview makes a tab active in a frame, so a
        // key pressed before the tab a click chose is active is undone by that click when the frame comes.
        const active = (n: number) =>
          settled(panels(window), (shown) => shown[1]?.[n]?.endsWith(" *") === true);
        const wait = promise(() => window.page.waitForTimeout(600));
        const inField = settled(
          focused(window),
          (now) => now?.startsWith("textbox Message") === true,
        );
        for (const [n, header, other, tab] of [
          [0, conversation, todo, "conversation"],
          [1, todo, conversation, "todo"],
        ] as const) {
          yield* promise(() => other.click());
          yield* active(1 - n);
          yield* promise(() => header.click());
          yield* active(n);
          yield* wait;
          const click = yield* focused(window);
          yield* promise(() => other.click());
          yield* active(1 - n);
          yield* press(window, mod(String(n + 1)));
          yield* active(n);
          yield* wait;
          const key = yield* tab === "conversation" ? inField : focused(window);
          // A click on a tab leaves the focus on its title. A key puts it in the message field of a
          // conversation, which asks for it, and on the title of a todo list, which has no such field.
          if (tab === "conversation") {
            expect(click).toBe("div New session");
            expect(key).toMatch(/^textbox Message/u);
          } else {
            expect(key).toBe(click);
            expect(key).toBe("div acme/todo/list");
          }
        }
        // Typing after the key lands at the end of the text the field already holds.
        yield* promise(() => todo.click());
        yield* active(1);
        yield* press(window, mod("1"));
        yield* inField;
        yield* promise(() => window.page.keyboard.type("hello"));
        expect(yield* fieldValue(message(window))).toBe("hello");
        yield* promise(() => todo.click());
        yield* active(1);
        yield* press(window, mod("1"));
        yield* inField;
        yield* promise(() => window.page.keyboard.type(" world"));
        expect(yield* fieldValue(message(window))).toBe("hello world");
        // The same after a key closes the tab in front of it, and after a key reopens it.
        yield* promise(() => todo.click());
        yield* active(1);
        yield* press(window, mod("w"));
        yield* inField;
        yield* promise(() => window.page.keyboard.type("!"));
        expect(yield* fieldValue(message(window))).toBe("hello world!");
        const onTodo = settled(focused(window), (now) => now === "div acme/todo/list");
        yield* press(window, mod("Shift+t"));
        yield* onTodo;
        yield* press(window, mod("1"));
        yield* inField;
        yield* press(window, mod("w"));
        yield* onTodo;
        yield* press(window, mod("Shift+t"));
        yield* inField;
        yield* promise(() => window.page.keyboard.type("?"));
        expect(yield* fieldValue(message(window))).toBe("hello world!?");
        // The focus is in the message field of the conversation shown, and Mod+1 names that tab.
        yield* press(window, mod("1"));
        yield* inField;
        yield* promise(() => message(window).click());
        yield* press(window, mod("1"));
        yield* wait;
        expect(yield* focused(window)).toMatch(/^textbox Message/u);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "put the focus after a shortcut where a click on the tab puts it",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations();
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        for (const entry of ["New session", "Automations", "Settings"])
          yield* openTab(window, entry);
        const titles = ["New session", "Automations", "Settings"];
        const byClick: Array<string | null> = [];
        const byKey: Array<string | null> = [];
        for (const [n, title] of titles.entries()) {
          yield* promise(() => tabHeader(window, titles[(n + 1) % 3] ?? "").click());
          yield* promise(() => window.page.waitForTimeout(300));
          yield* promise(() => tabHeader(window, title).click());
          yield* promise(() => window.page.waitForTimeout(500));
          byClick.push(yield* focused(window));
          yield* promise(() => tabHeader(window, titles[(n + 1) % 3] ?? "").click());
          yield* promise(() => window.page.waitForTimeout(300));
          yield* press(window, mod(String(n + 1)));
          yield* promise(() => window.page.waitForTimeout(500));
          byKey.push(yield* focused(window));
        }
        expect(byKey[0]).toMatch(/^textbox Message/u);
        expect(byKey.slice(1)).toStrictEqual(byClick.slice(1));
        // Typing works after a key, and so does the next key.
        yield* press(window, mod("1"));
        yield* settled(focused(window), (is) => is?.startsWith("textbox Message") === true);
        yield* promise(() => window.page.keyboard.type("hello"));
        expect(yield* fieldValue(message(window))).toBe("hello");
        yield* press(window, mod("2"));
        yield* settled(panels(window), (shown) => shown[0]?.[1] === "Automations *");
      }).pipe(Effect.scoped),
    240_000,
  );
});
