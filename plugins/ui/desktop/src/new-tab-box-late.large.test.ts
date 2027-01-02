import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, type Window } from "../test/electron.ts";
import { mod, plus, press } from "../test/keys-home.ts";
import { launch, panels, promise, settled } from "../test/layout-window.ts";
import {
  boxReady,
  lateCount,
  lateFiles,
  lateInBar,
  lossSoFar,
  pressUntilOpen,
  recordLoss,
  release,
  releaseThen,
  releaseThenMouse,
  typeKeys,
  untilStill,
} from "../test/late-plugin.ts";
import {
  fieldFocused,
  fieldOf,
  groupsIn,
  headings,
  searchBox,
  tabBox,
  typeIn,
} from "../test/new-tab-box.ts";
import { FirstParty, paletteOff, picoHomeWith, startDaemon } from "../test/pico.ts";
import { written } from "../test/user-plugins.ts";
import { chosen } from "../test/window-tabs.ts";

const homeWithLatePlugin = (extraToml = "") =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(extraToml);
    yield* written(home.home, "late", lateFiles);
    yield* startDaemon(home);
    return home;
  });

const open = (window: Window, way: "plus" | "mod+t" | "mod+k") =>
  way === "plus"
    ? promise(() => plus(window).click())
    : press(window, mod(way === "mod+t" ? "t" : "k"));

const openDialogs = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() =>
      [...document.querySelectorAll("dialog[open]")].map((each) => each.getAttribute("aria-label")),
    ),
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "10 minutes",
})("the New tab box of a window that starts before one of its plugins is loaded", (it) => {
  it.effect(
    "stays open with the query and the focus while the late plugin joins, from the + of a Panel, Mod+T and Mod+K, and then opens the tab that was chosen",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWithLatePlugin();
        for (const way of ["plus", "mod+t", "mod+k"] as const) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const window = yield* launch(home.home, yield* tempDir);
              yield* boxReady(window);
              const box = way === "mod+k" ? searchBox(window) : tabBox(window);
              yield* open(window, way);
              yield* promise(() => box.waitFor());
              yield* settled(fieldFocused(box), (focused) => focused, "20 seconds");
              yield* typeKeys(window, "Ses", 30);
              expect(yield* lateCount(window), "the late plugin is still to come").toBe(0);
              yield* recordLoss(window);

              yield* release(window);
              yield* typeKeys(window, "sions", 150);
              yield* lateInBar(window);
              yield* Effect.sleep("1 second");
              expect(
                yield* lossSoFar(window),
                `${way}: what the join took from the box`,
              ).toStrictEqual([]);
              expect(yield* openDialogs(window)).toStrictEqual([
                way === "mod+k" ? "Search" : "New tab",
              ]);
              expect(yield* promise(() => fieldOf(box).inputValue())).toBe("Sessions");
              expect(yield* fieldFocused(box)).toBe(true);

              yield* promise(() => chosen(window, "Sessions").click());
              yield* settled(panels(window), (shown) => shown[0]?.includes("Sessions *") === true);
            }),
          );
        }
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "shows the late plugin's tab in the + menu and its command in Mod+K once it has joined, also when the box was open",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWithLatePlugin();
        const window = yield* launch(home.home, yield* tempDir);
        yield* boxReady(window);
        yield* open(window, "plus");
        yield* promise(() => tabBox(window).waitFor());
        yield* release(window);
        yield* lateInBar(window);
        expect(yield* promise(() => tabBox(window).isVisible())).toBe(true);
        yield* press(window, "Escape");
        yield* promise(() => tabBox(window).waitFor({ state: "hidden" }));

        yield* pressUntilOpen(window, mod("k"), searchBox(window));
        yield* typeIn(searchBox(window), "Late hello");
        yield* promise(() => chosen(window, "Late hello", "command").waitFor());
        yield* press(window, "Escape");
        yield* promise(() => searchBox(window).waitFor({ state: "hidden" }));

        yield* open(window, "plus");
        yield* promise(() => tabBox(window).waitFor());
        yield* settled(
          groupsIn(tabBox(window)),
          (groups) => headings(groups).length > 0,
          "20 seconds",
        );
        yield* typeIn(tabBox(window), "late");
        yield* settled(
          groupsIn(tabBox(window)),
          (groups) => groups.some(({ rows }) => rows.some(({ text }) => /late/iu.test(text))),
          "20 seconds",
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "answers a + that falls at the moment the late plugin joins with one box, and none twice",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWithLatePlugin();
        for (const way of ["plus"] as const) {
          for (const delay of [0, 20, 40, 60]) {
            yield* Effect.scoped(
              Effect.gen(function* () {
                const window = yield* launch(home.home, yield* tempDir);
                yield* boxReady(window);
                yield* untilStill(window);
                expect(yield* lateCount(window), "the late plugin is still to come").toBe(0);
                yield* releaseThen(window, way, delay);
                yield* lateInBar(window);
                yield* Effect.sleep("1500 millis");
                const dropdown = yield* promise(() => window.page.getByRole("menuitem").count());
                expect(
                  [yield* openDialogs(window), dropdown],
                  `${way} after ${delay} ms: open dialogs, then entries of a dropdown`,
                ).toStrictEqual([["New tab"], 0]);
              }),
            );
          }
        }
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "answers a real mouse click on the + at the moment the late plugin joins with one box",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWithLatePlugin();
        for (const delay of [0, 30, 60]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const window = yield* launch(home.home, yield* tempDir);
              yield* boxReady(window);
              yield* untilStill(window);
              expect(yield* lateCount(window), "the late plugin is still to come").toBe(0);
              yield* releaseThenMouse(window, delay);
              yield* lateInBar(window);
              yield* Effect.sleep("1500 millis");
              const dropdown = yield* promise(() => window.page.getByRole("menuitem").count());
              expect(
                [yield* openDialogs(window), dropdown],
                `mouse after ${delay} ms: open dialogs, then entries of a dropdown`,
              ).toStrictEqual([["New tab"], 0]);
            }),
          );
        }
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "keeps the dropdown of the + open and usable while the late plugin joins, when palette-ui is off",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWithLatePlugin(paletteOff);
        const window = yield* launch(home.home, yield* tempDir);
        yield* open(window, "plus");
        yield* promise(() => window.page.getByRole("menuitem", { name: "Sessions" }).waitFor());
        yield* release(window);
        yield* lateInBar(window);
        yield* Effect.sleep("1 second");
        yield* promise(() => chosen(window, "Sessions").click());
        yield* settled(panels(window), (shown) => shown[0]?.includes("Sessions *") === true);
      }).pipe(Effect.scoped),
    300_000,
  );
});
