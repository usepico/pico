import * as Effect from "effect/Effect";
import { type Window } from "./electron.ts";
import { promise } from "./layout-window.ts";

// Puts a button that sets itself visible into the first Space that is not shown, and answers the Tab
// presses, of 40 from the title of the shown Space, on which focus was inside it.
export const tabStopsInHiddenSpace = ({ page }: Window) =>
  Effect.gen(function* () {
    yield* promise(() =>
      page.evaluate(() => {
        const stray = document.createElement("button");
        stray.dataset["stray"] = "";
        stray.setAttribute("style", "visibility: visible !important");
        document.querySelector(".pico-space-dock[hidden]")?.append(stray);
      }),
    );
    if ((yield* promise(() => page.locator("[data-stray]").count())) !== 1)
      throw new Error("no Space that is not shown");
    yield* promise(() => page.locator('.pico-space-title[aria-pressed="true"]').focus());
    const tabbed: Array<number> = [];
    for (let press = 0; press < 40; press++) {
      yield* promise(() => page.keyboard.press("Tab"));
      const inside = yield* promise(() =>
        page.evaluate(() => document.activeElement?.closest("[data-stray]") !== null),
      );
      if (inside) tabbed.push(press);
    }
    return tabbed;
  });
