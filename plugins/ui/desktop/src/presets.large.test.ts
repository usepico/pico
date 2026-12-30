import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, quit, shownOnLinux, type Window } from "../test/electron.ts";
import { kept } from "../test/drafts.ts";
import { keysButton, mod, press } from "../test/keys-home.ts";
import {
  launch,
  panels,
  promise,
  settled,
  showsPanels,
  spaces,
  textIn,
} from "../test/layout-window.ts";
import {
  boxes,
  dragSash,
  emptyPanels,
  newBlankSpace,
  newSpaceFrom,
  sidebarIs,
  sidebarShown,
  viewport,
  widths,
  widthsSettle,
} from "../test/presets.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";

const enabled = (name: string) => `[plugins."${name}"]\nenabled = true\n`;

// The gap between two Panels, which a Panel's size may differ by.
const gap = 8;
const near = (width: number | undefined, expected: number) =>
  Math.abs((width ?? 0) - expected) <= gap;

const typesInChat = (window: Window) =>
  Effect.gen(function* () {
    yield* settled(
      promise(() =>
        window.page.evaluate(() => document.activeElement?.hasAttribute("data-message-field")),
      ),
      (isField) => isField === true,
    );
    yield* promise(() => window.page.keyboard.type("hello"));
    expect(
      yield* promise(() =>
        textIn(window.page.locator(".pico-space-dock:not([hidden]) [data-message-field]").first()),
      ),
    ).toBe("hello");
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.firstOpenHooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a layout from a plugin's preset", (it) => {
  it.effect(
    "keeps its side Panel at 30% of the Panels' width within 320 and 480 px at 1024, 1600 and 2400 px, after a resize and a restart, and stops the sash at those limits",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(enabled("@acme/side-preset-ui"));
        yield* startDaemon(home);
        const userData = yield* tempDir;
        const first = yield* launch(home.home, userData);
        yield* newSpaceFrom(first, "Notes beside");
        yield* showsPanels(first, [[], ["Notes *"]]);
        // 8 px at each side of the Panels, and 8 between them.
        const sides = [
          [1024, 320],
          [1600, 0.3 * (1600 - 24)],
          [2400, 480],
        ] as const;
        for (const [width, side] of sides) {
          yield* viewport(first, width, 700);
          yield* widthsSettle(
            first,
            ([left, right]) => near((left ?? 0) + (right ?? 0), width - 24) && near(right, side),
          );
          const [main, right] = yield* widths(first);
          expect(near(right, side)).toBe(true);
          expect(near((main ?? 0) + (right ?? 0), width - 24)).toBe(true);
        }
        yield* quit(first);
        const second = yield* launch(home.home, userData);
        yield* viewport(second, 2400, 700);
        yield* widthsSettle(
          second,
          ([left, right]) => near((left ?? 0) + (right ?? 0), 2400 - 24) && near(right, 480),
        );
        yield* viewport(second, 1024, 700);
        yield* widthsSettle(
          second,
          ([left, right]) => near((left ?? 0) + (right ?? 0), 1024 - 24) && near(right, 320),
        );
        yield* viewport(second, 1600, 700);
        yield* widthsSettle(second, ([left, right]) => near((left ?? 0) + (right ?? 0), 1600 - 24));
        yield* dragSash(second, 900);
        expect(near((yield* widths(second))[1], 320)).toBe(true);
        yield* dragSash(second, -1200);
        expect(near((yield* widths(second))[1], 480)).toBe(true);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "gives a blank Space the layout chosen on its page, in that Space and not another, and applies a double click once",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown[0]?.[0] === "New session *");
        const draftCount = Effect.map(kept(window), ({ drafts }) => drafts.length);
        const choose = (label: string, clicks = 1) =>
          promise(() =>
            window.page.locator(".pico-preset", { hasText: label }).click({ clickCount: clicks }),
          );

        yield* newBlankSpace(window);
        yield* settled(
          emptyPanels(window),
          ([page]) => page?.includes("Start from a layout") ?? false,
        );
        yield* choose("Automations");
        yield* settled(sidebarShown(window), (shown) => shown[0] === "Automations");
        expect(yield* spaces(window)).toStrictEqual(["Space 1", "Space 2 *"]);
        expect(yield* panels(window)).toStrictEqual([[]]);
        expect(yield* emptyPanels(window)).toStrictEqual([
          expect.stringContaining("Open something from Automations on the left"),
        ]);

        yield* newBlankSpace(window);
        yield* settled(
          emptyPanels(window),
          ([page]) => page?.includes("Start from a layout") ?? false,
        );
        yield* choose("Chat", 2);
        yield* settled(panels(window), (shown) => shown[0]?.[0] === "New session *");
        yield* sidebarIs(window, ["Sessions"]);
        expect(yield* spaces(window)).toStrictEqual(["Space 1", "Space 2", "Space 3 *"]);
        yield* Effect.sleep("1 second");
        expect(yield* panels(window)).toStrictEqual([["New session *"]]);
        expect(yield* draftCount).toBe(2);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "grows the picture of a chosen layout into its sidebar and Panels over about half a second, and not at all for a person who asks for less motion",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* shownOnLinux(window);
        yield* settled(panels(window), (shown) => shown[0]?.[0] === "New session *");
        const growing = () =>
          promise(() => window.page.locator(".pico-grow").evaluateAll((boxes) => boxes.length));
        const choose = (label: string) =>
          promise(() => window.page.locator(".pico-preset", { hasText: label }).click());
        const blankPage = () =>
          settled(emptyPanels(window), ([page]) => page?.includes("Start from a layout") ?? false);

        yield* promise(() => window.page.emulateMedia({ reducedMotion: "reduce" }));
        yield* newBlankSpace(window);
        yield* blankPage();
        yield* choose("Automations");
        yield* settled(sidebarShown(window), (shown) => shown[0] === "Automations");
        expect(yield* growing()).toBe(0);

        yield* promise(() => window.page.emulateMedia({ reducedMotion: "no-preference" }));
        yield* newBlankSpace(window);
        yield* blankPage();
        yield* choose("Chat");
        yield* settled(growing(), (boxes) => boxes === 2);
        yield* settled(growing(), (boxes) => boxes === 0);
        yield* settled(panels(window), (shown) => shown[0]?.[0] === "New session *");
        yield* sidebarIs(window, ["Sessions"]);
        yield* typesInChat(window);

        yield* newSpaceFrom(window, "Chat");
        yield* settled(panels(window), (shown) => shown[0]?.[0] === "New session *");
        yield* typesInChat(window);

        // The chevron's menu closes before its row's layout is made, and the layout still grows from the picture.
        yield* newSpaceFrom(window, "Automations");
        yield* settled(growing(), (boxes) => boxes === 2);
        yield* settled(growing(), (boxes) => boxes === 0);
        yield* sidebarIs(window, ["Automations"]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "lays out a column of Panels and a row inside a column by their shares and limits, in a Space the chevron makes",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(enabled("@acme/side-preset-ui"));
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* newSpaceFrom(window, "Stacked");
        yield* showsPanels(window, [["Notes *"], [], []]);
        yield* viewport(window, 1000, 1000);
        // The top Panel is 30% of the height up to 240 px, and the row below splits 60% and 40%.
        yield* settled(boxes(window), (each) => each.length === 3 && near(each[0]?.height, 240));
        const [top, left, right] = (yield* boxes(window)).toSorted(
          (a, b) => a.y - b.y || a.x - b.x,
        );
        expect(near(top?.height, 240)).toBe(true);
        expect(near(top?.width, 1000 - 16)).toBe(true);
        expect(near(left?.y, (top?.y ?? 0) + (top?.height ?? 0) + gap)).toBe(true);
        const row = (left?.width ?? 0) + (right?.width ?? 0);
        expect(near(row, 1000 - 16 - gap)).toBe(true);
        expect(near(right?.width, 0.4 * (1000 - 16 - gap))).toBe(true);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "still closes, reopens and opens tabs by key in a Space made from a layout, and on its blank page",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* promise(() => keysButton(window).waitFor());
        yield* settled(panels(window), (shown) => shown[0]?.[0] === "New session *");
        yield* newBlankSpace(window);
        yield* settled(
          emptyPanels(window),
          ([page]) => page?.includes("Start from a layout") ?? false,
        );
        yield* press(window, mod("t"));
        yield* promise(() =>
          window.page.getByRole("menuitem", { name: "Sessions", exact: true }).waitFor(),
        );
        yield* press(window, "Escape");
        yield* promise(() => window.page.locator(".pico-preset", { hasText: "Chat" }).click());
        yield* settled(panels(window), (shown) => shown[0]?.[0] === "New session *");
        yield* press(window, mod("1"));
        yield* press(window, mod("w"));
        yield* settled(panels(window), (shown) => shown.length === 1 && shown[0]?.length === 0);
        yield* promise(() =>
          window.page.getByRole("button", { name: /Reopen closed tab/ }).waitFor(),
        );
        yield* press(window, mod("Shift+T"));
        yield* settled(panels(window), (shown) => shown[0]?.[0] === "New session *");
        yield* press(window, mod("t"));
        yield* promise(() =>
          window.page.getByRole("menuitem", { name: "Sessions", exact: true }).waitFor(),
        );
        yield* press(window, "Escape");
        expect(yield* spaces(window)).toStrictEqual(["Space 1", "Space 2 *"]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "has no Chat preset and still opens and makes blank Spaces when workspaces-ui is off",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith('[plugins."@usepico/workspaces-ui"]\nenabled = false\n');
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* settled(
          emptyPanels(window),
          ([page]) => page?.includes("Start from a layout") ?? false,
        );
        expect(yield* panels(window)).toStrictEqual([[]]);
        yield* newBlankSpace(window);
        yield* settled(spaces(window), (shown) => shown.length === 2);
        const names = yield* promise(() =>
          window.page.locator(".pico-space-dock:not([hidden]) .pico-preset").allInnerTexts(),
        );
        expect(names.map((text) => text.split("\n")[0])).toStrictEqual(["Automations"]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "outlines the Panels of a layout over the Space where they land when it is chosen, to within the gap, whether it has a sidebar or not",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(enabled("@acme/side-preset-ui"));
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown[0]?.[0] === "New session *");
        const outlined = () =>
          promise(() =>
            window.page.locator(".pico-outline-panel").evaluateAll((outline) =>
              outline.map((box) => {
                const { x, y, width, height } = box.getBoundingClientRect();
                return {
                  x: Math.round(x),
                  y: Math.round(y),
                  width: Math.round(width),
                  height: Math.round(height),
                };
              }),
            ),
          );
        for (const [label, sidebar] of [
          ["Notes beside", false],
          ["Chat", true],
        ] as const) {
          yield* newBlankSpace(window);
          yield* settled(
            emptyPanels(window),
            ([page]) => page?.includes("Start from a layout") ?? false,
          );
          const card = window.page.locator(".pico-preset", { hasText: label });
          yield* promise(() => card.hover());
          yield* settled(outlined(), (each) => each.length > 0);
          const expected = yield* outlined();
          yield* promise(() => card.click());
          yield* settled(boxes(window), (each) => each.length === expected.length);
          yield* Effect.sleep("700 millis");
          const landed = (yield* boxes(window)).toSorted((a, b) => a.x - b.x);
          expect(landed.length).toBe(expected.length);
          landed.forEach((box, at) => {
            for (const key of ["x", "y", "width", "height"] as const)
              expect(near(box[key], expected[at]?.[key] ?? -1)).toBe(true);
          });
          expect((yield* sidebarShown(window)).length).toBe(sidebar ? 1 : 0);
        }
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "draws the pictures of a blank page in the proportions of the window it has now, with no loss of the name being typed or its focus",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(enabled("@acme/side-preset-ui"));
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* shownOnLinux(window);
        yield* newBlankSpace(window);
        const side = () =>
          promise(() =>
            window.page
              .locator(".pico-space-dock:not([hidden]) .pico-preset", { hasText: "Notes beside" })
              .locator('[data-panel="side"]')
              .evaluate((box) => {
                const frame = box.parentElement?.getBoundingClientRect().width ?? 1;
                return Math.round((box.getBoundingClientRect().width / frame) * 100);
              }),
          );
        yield* viewport(window, 1024, 700);
        yield* promise(() =>
          window.page.locator(".pico-space-dock:not([hidden]) .pico-empty-title").click(),
        );
        yield* promise(() => window.page.keyboard.type("Notes"));
        yield* settled(side(), (share) => share >= 30 && share <= 33);
        yield* viewport(window, 2400, 900);
        yield* settled(side(), (share) => share >= 19 && share <= 21);
        const typed = yield* promise(() =>
          window.page.evaluate(() => {
            const field = document.activeElement;
            return field instanceof HTMLInputElement
              ? [field.className, field.value]
              : [String(document.activeElement?.className)];
          }),
        );
        expect(typed).toStrictEqual(["pico-empty-title", "Space 2Notes"]);
        yield* viewport(window, 1024, 700);
        yield* settled(side(), (share) => share >= 30 && share <= 33);
      }).pipe(Effect.scoped),
    120_000,
  );
});
