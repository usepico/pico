import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, type Window } from "../test/electron.ts";
import {
  focused,
  homeWithAutomations,
  keysButton,
  keysList,
  keysPlugin,
  launchWithKeys,
  message,
  openTab,
  press,
  show,
} from "../test/keys-home.ts";
import { newSpace, panels, promise, settled, spaces, textIn } from "../test/layout-window.ts";
import { FirstParty, paletteOff } from "../test/pico.ts";

const rows = ({ page }: Window) =>
  promise(() =>
    page
      .locator(".pico-recent:not([hidden]) .pico-recent-row")
      .evaluateAll((all) =>
        all.map(
          (row) =>
            `${row.querySelector(".pico-recent-space")?.textContent}: ${row.querySelector(".pico-recent-name")?.textContent}${row.getAttribute("aria-selected") === "true" ? " *" : ""}`,
        ),
      ),
  );

// How the list looks: the fill of the chosen row against the others, the card's width, and whether the
// overlay is displayed.
const look = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => {
      const fill = (row: Element) => getComputedStyle(row).backgroundColor;
      const chosen = document.querySelector('.pico-recent-row[aria-selected="true"]');
      const other = document.querySelector('.pico-recent-row[aria-selected="false"]');
      const card = document.querySelector(".pico-recent-card");
      const overlay = document.querySelector(".pico-recent");
      return {
        chosenFilled: chosen !== null && other !== null && fill(chosen) !== fill(other),
        width: card?.getBoundingClientRect().width ?? 0,
        shown: overlay === null ? null : getComputedStyle(overlay).display !== "none",
      };
    }),
  );

const announced = ({ page }: Window) =>
  promise(() => page.locator("div.pico-visually-hidden[role=status]").textContent());

const hold = ({ page }: Window, key: string) => promise(() => page.keyboard.down(key));
const release = ({ page }: Window, key: string) => promise(() => page.keyboard.up(key));

const tabsOpened = (window: Window) =>
  Effect.gen(function* () {
    yield* settled(panels(window), (shown) => shown.length === 1);
    for (const entry of ["Automations", "Settings", "New session"]) yield* openTab(window, entry);
    yield* settled(
      promise(() => message(window).isVisible()),
      (is) => is,
    );
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the switcher between recently used tabs in the desktop window", (it) => {
  it.effect(
    "goes back with a quick Ctrl+Tab and returns, across Panels and Spaces, and keeps the focus where typing works",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations(paletteOff);
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        yield* tabsOpened(window);
        expect(yield* show(window)).toBe("Automations, Settings, New session *");

        yield* press(window, "Control+Tab");
        yield* settled(show(window), (tabs) => tabs === "Automations, Settings *, New session");
        yield* press(window, "Control+Tab");
        yield* settled(show(window), (tabs) => tabs === "Automations, Settings, New session *");
        yield* settled(focused(window), (is) => is?.startsWith("textbox") === true);
        yield* promise(() => page.keyboard.type("harbor"));
        expect(yield* promise(() => textIn(message(window)))).toBe("harbor");
        expect(yield* promise(() => page.locator(".pico-recent:not([hidden])").count())).toBe(0);

        yield* newSpace(window);
        yield* settled(spaces(window), (all) => all.length === 2);
        yield* openTab(window, "Settings");
        yield* settled(spaces(window), (all) => all.at(-1)?.endsWith("*") === true);
        yield* press(window, "Control+Tab");
        yield* settled(spaces(window), (all) => all[0]?.endsWith("*") === true);
        expect(yield* show(window)).toBe("Automations, Settings, harbor *");
        yield* press(window, "Control+Tab");
        yield* settled(spaces(window), (all) => all[1]?.endsWith("*") === true);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "shows the list while Ctrl is held, with Space names, moves with Tab and Shift+Tab, opens at the release, and closes on Escape",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations(paletteOff);
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        yield* tabsOpened(window);
        yield* newSpace(window);
        yield* openTab(window, "Settings");
        yield* settled(spaces(window), (all) => all.at(-1)?.endsWith("*") === true);

        yield* hold(window, "Control");
        yield* press(window, "Tab");
        yield* settled(rows(window), (list) => list.length === 4);
        expect(yield* rows(window)).toStrictEqual([
          "Space 2: Settings",
          "Space 1: New session *",
          "Space 1: Settings",
          "Space 1: Automations",
        ]);
        expect(yield* announced(window)).toBe("New session, Space 1");
        const looks = yield* look(window);
        expect(looks.chosenFilled).toBe(true);
        expect(looks.width).toBeLessThanOrEqual(440);
        expect(looks.shown).toBe(true);
        yield* press(window, "Tab");
        yield* press(window, "Shift+Tab");
        yield* press(window, "Shift+Tab");
        yield* settled(announced(window), (text) => text === "Settings, Space 2");
        expect(yield* focused(window)).not.toBeNull();
        yield* press(window, "Tab");
        yield* press(window, "Tab");
        yield* settled(announced(window), (text) => text === "Settings, Space 1");
        yield* release(window, "Control");
        yield* settled(rows(window), (list) => list.length === 0);
        expect((yield* look(window)).shown).toBe(false);
        yield* settled(spaces(window), (all) => all[0]?.endsWith("*") === true);
        expect(yield* show(window)).toBe("Automations, Settings *, New session");

        // Escape closes the list and leaves the tab as it was.
        yield* hold(window, "Control");
        yield* press(window, "Tab");
        yield* settled(rows(window), (list) => list.length === 4);
        yield* press(window, "Escape");
        yield* settled(rows(window), (list) => list.length === 0);
        yield* release(window, "Control");
        yield* promise(() => page.waitForTimeout(300));
        expect(yield* show(window)).toBe("Automations, Settings *, New session");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "leaves the focus in the message field after Escape and the release of Control",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations();
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        yield* tabsOpened(window);
        yield* promise(() => message(window).click());
        yield* promise(() => page.keyboard.type("a"));
        yield* hold(window, "Control");
        yield* press(window, "Tab");
        yield* settled(rows(window), (list) => list.length === 3);
        yield* press(window, "Escape");
        yield* settled(rows(window), (list) => list.length === 0);
        yield* release(window, "Control");
        yield* promise(() => page.waitForTimeout(300));
        expect(yield* show(window)).toBe("Automations, Settings, a *");
        expect(yield* focused(window)).toBe("textbox Message");
        yield* promise(() => page.keyboard.type("b"));
        expect(yield* promise(() => textIn(message(window)))).toBe("ab");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "ends the hold when the window loses the focus, and does nothing while the shortcut list is open",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations();
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        yield* tabsOpened(window);

        yield* hold(window, "Control");
        yield* press(window, "Tab");
        yield* settled(rows(window), (list) => list.length === 3);
        yield* promise(() => page.evaluate(() => globalThis.dispatchEvent(new Event("blur"))));
        yield* settled(rows(window), (list) => list.length === 0);
        yield* release(window, "Control");
        yield* promise(() => page.waitForTimeout(300));
        expect(yield* show(window)).toBe("Automations, Settings, New session *");
        yield* press(window, "Control+Tab");
        yield* settled(show(window), (tabs) => tabs === "Automations, Settings *, New session");

        yield* promise(() => keysButton(window).click());
        yield* promise(() => keysList(window).waitFor());
        yield* press(window, "Control+Tab");
        yield* promise(() => page.waitForTimeout(300));
        expect(yield* promise(() => page.locator(".pico-recent:not([hidden])").count())).toBe(0);
        expect(yield* show(window)).toBe("Automations, Settings *, New session");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "follows a user's plugin that rebinds the command to Ctrl+Alt+J",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations("", {
          keys: keysPlugin(
            "keys",
            "final",
            `(all) => all.map((each) => each.command === "pico/ui/next-recent-tab" ? { ...each, key: "Ctrl+Alt+J" } : each)`,
          ),
        });
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        yield* promise(() => window.page.reload());
        yield* promise(() => keysButton(window).waitFor());
        yield* tabsOpened(window);
        yield* press(window, "Control+Tab");
        yield* promise(() => window.page.waitForTimeout(300));
        expect(yield* show(window)).toBe("Automations, Settings, New session *");

        yield* hold(window, "Control");
        yield* hold(window, "Alt");
        yield* press(window, "j");
        yield* settled(rows(window), (list) => list.length === 3);
        yield* release(window, "Alt");
        expect((yield* rows(window)).length).toBe(3);
        yield* release(window, "Control");
        yield* settled(show(window), (tabs) => tabs === "Automations, Settings *, New session");
      }).pipe(Effect.scoped),
    240_000,
  );
});
