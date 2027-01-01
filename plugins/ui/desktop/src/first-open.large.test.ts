import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { tempDir } from "@usepico/kernel/testing";
import { kept } from "../test/drafts.ts";
import { BuiltApp, quit, shownOnLinux } from "../test/electron.ts";
import {
  launch as launchHidden,
  panels,
  promise,
  settled,
  spaces,
  statusOf,
  tabIn,
} from "../test/layout-window.ts";
import {
  emptyPanels,
  newBlankSpace,
  setStoredLayout,
  sidebarIs,
  sidebarShown,
  storedLayout,
} from "../test/presets.ts";
import { changeUi, FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";
import type { Window } from "../test/electron.ts";

// A hidden window on Linux never positions the content of a sidebar, which stays visibility: hidden and reads as no text.
const launch = (...args: Parameters<typeof launchHidden>) =>
  Effect.tap(launchHidden(...args), shownOnLinux);

// The window as a first open leaves it: Space 1, the Sessions sidebar and a new chat.
const showsChat = (window: Window) =>
  Effect.gen(function* () {
    yield* settled(
      panels(window),
      (shown) => shown.length === 1 && shown[0]?.[0] === "New session *",
    );
    expect(yield* spaces(window)).toStrictEqual(["Space 1 *"]);
    yield* sidebarIs(window, ["Sessions"]);
    yield* promise(() => window.page.getByRole("button", { name: "Choose a workspace" }).waitFor());
  });

const emptyDock =
  '{"grid":{"root":{"type":"branch","data":[{"type":"leaf","data":{"views":[],"id":"1"},"size":100}],"size":100},"width":100,"height":100,"orientation":"HORIZONTAL"},"panels":{},"activeGroup":"1"}';

const draftCount = (window: Window) => Effect.map(kept(window), ({ drafts }) => drafts.length);

const startsFromHandler = (late: boolean) =>
  Effect.gen(function* () {
    const toml = '[plugins."@acme/first-open-ui"]\nenabled = true\n';
    for (const [named, expected] of [
      ['"pico/automation-ui/automations"', "Automations"],
      ["null", undefined],
      ['"acme/nobody/offers"', undefined],
    ] as const) {
      const home = yield* picoHomeWith(toml);
      yield* changeUi(
        home.home,
        "first-open-ui",
        (source) =>
          `${late ? "await new Promise((resolve) => setTimeout(resolve, 2000));\n" : ""}${source.replace('"pico/automation-ui/automations"', named)}`,
      );
      yield* startDaemon(home);
      const window = yield* launch(home.home, yield* tempDir);
      if (expected === undefined) {
        yield* settledSlowly(
          emptyPanels(window),
          ([page]) => page?.includes("Start from a layout") ?? false,
        );
        expect(yield* sidebarShown(window)).toStrictEqual([]);
      } else {
        yield* settledSlowly(
          emptyPanels(window),
          ([page]) => page?.includes(`Open something from ${expected}`) ?? false,
        );
        yield* sidebarIs(window, [expected]);
      }
      expect(yield* draftCount(window)).toBe(0);
      yield* quit(window);
    }
  }).pipe(Effect.scoped);

const settledSlowly = <A>(read: Effect.Effect<A>, check: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("100 millis"), until: check }),
    Effect.timeoutOrElse({
      duration: "20 seconds",
      orElse: () => Effect.flatMap(read, (last) => Effect.die(`still ${JSON.stringify(last)}`)),
    }),
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.firstOpenHooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the first open of the desktop window", (it) => {
  it.effect(
    "shows Space 1 with the Sessions sidebar and one new chat with no click and no workspace, again after a quit with no second chat, and an empty Panel again once its tabs were closed",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const userData = yield* tempDir;
        const first = yield* launch(home.home, userData);
        yield* showsChat(first);
        expect(yield* script("pico/workspaces/list", {})).toStrictEqual([]);
        expect(yield* draftCount(first)).toBe(1);
        yield* settled(storedLayout(first), (stored) => stored !== undefined);
        yield* quit(first);

        const second = yield* launch(home.home, userData);
        yield* showsChat(second);
        expect(yield* draftCount(second)).toBe(1);
        yield* promise(() =>
          tabIn(second, 0, "New session")
            .getByRole("button", { name: /^Close/u })
            .click(),
        );
        yield* settled(panels(second), (shown) => shown.length === 1 && shown[0]?.length === 0);
        yield* settled(storedLayout(second), (stored) => stored?.includes('"views":[]') ?? false);
        yield* quit(second);

        const third = yield* launch(home.home, userData);
        yield* settled(emptyPanels(third), (shown) => shown.length === 1);
        expect(yield* panels(third)).toStrictEqual([[]]);
        yield* sidebarIs(third, ["Sessions"]);
        expect(yield* emptyPanels(third)).toStrictEqual([
          expect.stringContaining("Open something from Sessions on the left"),
        ]);
        expect(yield* draftCount(third)).toBe(0);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "starts as a first open again when its stored layout cannot be read, with one chat and no second draft, and shows a layout saved by an older start as it is, running no preset",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* startDaemon(home);
        const userData = yield* tempDir;
        const first = yield* launch(home.home, userData);
        yield* showsChat(first);
        yield* settled(storedLayout(first), (stored) => stored !== undefined);
        yield* setStoredLayout(first, "{");
        yield* quit(first);

        const second = yield* launch(home.home, userData);
        yield* showsChat(second);
        yield* settled(draftCount(second), (count) => count === 1);
        yield* settled(storedLayout(second), (stored) => stored?.startsWith('{"current') ?? false);
        // What a start before presets stored: no blank flag and no limits.
        yield* setStoredLayout(
          second,
          `{"current":"space-1","spaces":[{"id":"space-1","title":"Mine","dock":${emptyDock},"recent":[]}]}`,
        );
        yield* quit(second);

        const third = yield* launch(home.home, userData);
        yield* settled(spaces(third), (shown) => shown.join() === "Mine *");
        yield* Effect.sleep("2 seconds");
        expect(yield* panels(third)).toStrictEqual([[]]);
        expect(yield* sidebarShown(third)).toStrictEqual([]);
        expect(yield* draftCount(third)).toBe(0);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "is usable at once while pico is away, shows the first open's chat once pico answers when nothing was touched, and does not add it to what the user opened first",
    () =>
      Effect.gen(function* () {
        // A home whose pico ran once, so that its window has a page to run, and is away now.
        const awayHome = function* () {
          const home = yield* picoHomeWith();
          yield* (yield* startDaemon(home)).stop;
          return home;
        };
        const home = yield* awayHome();
        const userData = yield* tempDir;
        const away = yield* launch(home.home, userData);
        const blank = away.page.getByTestId("ui-desktop/empty-panel");
        yield* promise(() => blank.waitFor({ state: "attached" }));
        // The blank page waits a second before it shows, as the connection line does, so a start that is
        // about to have its chat does not flash it.
        expect(
          yield* promise(() => blank.evaluate((page) => getComputedStyle(page).visibility)),
        ).toBe("hidden");
        yield* promise(() => blank.waitFor({ timeout: 4_000 }));
        yield* settled(statusOf(away), (status) => status === "Disconnected");
        expect(yield* spaces(away)).toStrictEqual(["Space 1 *"]);
        expect(yield* storedLayout(away)).toBeUndefined();
        // The same window stays open while pico starts, and gets its chat with no click.
        yield* startDaemon(home);
        yield* showsChat(away);
        expect(yield* draftCount(away)).toBe(1);
        yield* quit(away);

        // A window that is closed while it waits, and opened again once pico runs, gets it too.
        const closed = yield* awayHome();
        const closedData = yield* tempDir;
        const waiting = yield* launch(closed.home, closedData);
        yield* settled(statusOf(waiting), (status) => status === "Disconnected");
        yield* quit(waiting);
        yield* startDaemon(closed);
        const again = yield* launch(closed.home, closedData);
        yield* showsChat(again);
        expect(yield* draftCount(again)).toBe(1);
        yield* quit(again);

        const other = yield* awayHome();
        const lone = yield* launch(other.home, yield* tempDir);
        yield* settled(statusOf(lone), (status) => status === "Disconnected");
        yield* newBlankSpace(lone);
        yield* startDaemon(other);
        yield* settled(statusOf(lone), (status) => status === "Connected");
        yield* Effect.sleep("3 seconds");
        expect(yield* spaces(lone)).toStrictEqual(["Space 1", "Space 2 *"]);
        expect(yield* panels(lone)).toStrictEqual([[]]);
        expect(yield* draftCount(lone)).toBe(0);
        yield* promise(() =>
          lone.page.locator(".pico-space-title", { hasText: "Space 1" }).click(),
        );
        expect(yield* panels(lone)).toStrictEqual([[]]);
        expect(yield* sidebarShown(lone)).toStrictEqual([]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "starts from the preset a user plugin's first-open handler names, and from the blank page when it names none or an id nobody offers",
    () => startsFromHandler(false),
    180_000,
  );

  it.effect(
    "waits for a user plugin's first-open handler that loads after the Chat preset has, and starts from what it names",
    () => startsFromHandler(true),
    180_000,
  );

  const slowFirstOpen = (home: string, ms: number) =>
    changeUi(
      home,
      "first-open-ui",
      (source) => `await new Promise((resolve) => setTimeout(resolve, ${ms}));\n${source}`,
    );
  const waiting =
    '[plugins."@acme/first-open-ui"]\nenabled = true\n[plugins."@acme/side-preset-ui"]\nenabled = true\n';

  it.effect(
    "saves the blank page when a preset the user chose while a plugin still loads fails, so a restart does not start the first open again",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(waiting);
        yield* slowFirstOpen(home.home, 6000);
        yield* startDaemon(home);
        const userData = yield* tempDir;
        const first = yield* launch(home.home, userData);
        const broken = first.page.locator(".pico-preset", { hasText: "Broken" });
        yield* promise(() => broken.click());
        yield* promise(() => first.page.getByText("Could not set up Broken").waitFor());
        yield* settled(storedLayout(first), (stored) => stored?.includes('"blank":true') ?? false);
        yield* quit(first);

        const second = yield* launch(home.home, userData);
        yield* Effect.sleep("8 seconds");
        expect(yield* panels(second)).toStrictEqual([[]]);
        expect(yield* sidebarShown(second)).toStrictEqual([]);
        expect(yield* draftCount(second)).toBe(0);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "ends at the first letter typed in the Space's name while a plugin still loads, and keeps the text and the focus when the plugin has loaded",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(waiting);
        yield* slowFirstOpen(home.home, 5000);
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        const field = window.page.locator(".pico-empty-title");
        yield* promise(() =>
          window.page
            .getByTestId("ui-desktop/empty-panel")
            .and(window.page.locator("[data-pending]"))
            .waitFor(),
        );
        yield* promise(() => field.focus());
        yield* promise(() => window.page.keyboard.type("Plans"));
        yield* promise(() =>
          window.page
            .getByTestId("ui-desktop/empty-panel")
            .and(window.page.locator(":not([data-pending])"))
            .waitFor(),
        );
        yield* Effect.sleep("7 seconds");
        expect(yield* promise(() => field.inputValue())).toContain("Plans");
        expect(
          yield* promise(() => field.evaluate((each) => document.activeElement === each)),
        ).toBe(true);
        expect(yield* panels(window)).toStrictEqual([[]]);
        expect(yield* sidebarShown(window)).toStrictEqual([]);
        expect(yield* draftCount(window)).toBe(0);

        // Without a letter typed, the same home gives the first open to the handler once it has loaded.
        const control = yield* launch(home.home, yield* tempDir);
        yield* settledSlowly(
          emptyPanels(control),
          ([page]) => page?.includes("Open something from Automations") ?? false,
        );
      }).pipe(Effect.scoped),
    180_000,
  );
});
