// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp, quit, type Window } from "../test/electron.ts";
import { panelWith } from "../test/panel-with.ts";
import { openFromMenu, panels, promise, settled } from "../test/layout-window.ts";
import { embedPlugin, setup as htmlSetup } from "../test/html-ui-window.ts";
import { FirstParty } from "../test/pico.ts";
import { storedRows } from "../test/stored-places.ts";
import {
  body,
  scrolledTo,
  setup,
  tabTitled,
  topOf,
  viewOf,
  wheelBy,
} from "../test/tab-places-window.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a tab id that a restart gives again", (it) => {
  it.effect(
    "opens the file at the top, though the closed tab it is named after was scrolled down",
    () =>
      Effect.gen(function* () {
        const { window, open, launch, link } = yield* setup;
        const idOf = (on: Window) =>
          promise(() =>
            body(on, "harbor.txt").evaluate((each) =>
              each.closest(".pico-tab")?.getAttribute("data-tab"),
            ),
          );
        yield* open(window, "log", "harbor.txt");
        yield* wheelBy(window, "harbor.txt", 900);
        yield* settled(topOf(window, "harbor.txt"), (top) => top > 500, "20 seconds");
        const closed = yield* idOf(window);
        yield* promise(() => tabTitled(window, "harbor.txt").click({ button: "middle" }));
        yield* Effect.sleep("1 second");
        yield* quit(window);
        const again = yield* launch();
        yield* settled(panels(again), (shown) => shown.length >= 1);
        yield* promise(() => tabTitled(again, "first").click());
        yield* promise(() => link(again, "log").click({ modifiers: ["ControlOrMeta"] }));
        yield* promise(() => viewOf(again, "harbor.txt").ready());
        expect(yield* idOf(again)).toBe(closed);
        yield* scrolledTo(again, "harbor.txt", 0);
      }).pipe(Effect.scoped),
    400_000,
  );
});

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a page that a plugin shows in its own tab", (it) => {
  it.effect(
    "changes no row when its reader scrolls it inside its frame",
    () =>
      Effect.gen(function* () {
        const { window, frame, userData } = yield* htmlSetup("", {}, embedPlugin);
        yield* openFromMenu(window, "me/embed/panel", undefined, panelWith(window, "Sessions"));
        const tall = frame("tall");
        yield* promise(() => tall.locator("#tall").waitFor({ timeout: 20_000 }));
        const box = yield* promise(() =>
          window.page.locator('iframe[title="tall"]:not([inert])').boundingBox(),
        );
        yield* promise(async () => {
          await window.page.mouse.move((box?.x ?? 0) + 20, (box?.y ?? 0) + 20);
          await window.page.mouse.wheel(0, 600);
        });
        yield* settled(
          promise(() => tall.locator("html").evaluate(() => scrollY)),
          (top) => top > 300,
          "20 seconds",
        );
        yield* Effect.sleep("1 second");
        yield* quit(window);
        expect(yield* storedRows(userData)).toStrictEqual([]);
      }).pipe(Effect.scoped),
    400_000,
  );
});
