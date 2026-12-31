import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import { boxOf, newSpace, promise, settled } from "../test/layout-window.ts";
import { FirstParty, saying, scriptOn } from "../test/pico.ts";
import { setup } from "../test/html-ui-window.ts";

const session = "01KDVDNA006WS0A7AS7VS1T4S1";
const conversation = 'section[aria-label^="Session "] [aria-label="Conversation"]';

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a Space that is not shown in the desktop window", (it) => {
  it.effect(
    "keeps a conversation scrolled up where it was, for a Space made after the scroll and for one that existed",
    () =>
      Effect.gen(function* () {
        const { home, window } = yield* setup();
        const { page } = window;
        const script = yield* scriptOn(home.home);
        for (let turn = 0; turn < 6; turn++) {
          const paragraphs = Array.from({ length: 30 }, (_, n) => `Paragraph ${turn}.${n}`);
          yield* script("pico/loop/send", {
            session,
            id: `01KDVDNAZ9GMVY4WD7SY5WZ${String(turn).padStart(3, "0")}`,
            text: saying(paragraphs.join("\n\n")),
          });
        }
        const scroller = page.locator(conversation);
        const top = () => scroller.evaluate((element) => Math.round(element.scrollTop));
        yield* settled(
          promise(() => scroller.evaluate((element) => element.scrollHeight)),
          (height) => height > 10_000,
        );
        const box = yield* boxOf(scroller);
        yield* promise(() => page.mouse.move(box.x + box.width / 2, box.y + box.height / 2));
        for (let step = 0; step < 9; step++) yield* promise(() => page.mouse.wheel(0, -100));
        yield* settled(promise(top), (place) => place === -900);

        yield* newSpace(window);
        yield* promise(() => page.locator(".pico-space-title").first().click());
        yield* settled(promise(top), (place) => place === -900);

        yield* promise(() => page.locator(".pico-space-title").nth(1).click());
        yield* promise(() => page.locator(".pico-space-title").first().click());
        yield* Effect.sleep("1 second");
        expect(yield* promise(top)).toBe(-900);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "takes no click for its tabs and reports them hidden, whatever its elements set as their visibility",
    () =>
      Effect.gen(function* () {
        const { window } = yield* setup();
        const { page } = window;
        yield* promise(() =>
          page.evaluate(() => {
            const dock = document.querySelector(".pico-space-dock:not([hidden])");
            if (dock === null) throw new Error("no Space is shown");
            const button = document.createElement("button");
            button.id = "stray";
            button.textContent = "Stray";
            button.style.cssText =
              "position:absolute;left:300px;top:300px;width:160px;height:60px;visibility:visible;background:red;z-index:99999";
            const popover = document.createElement("div");
            popover.id = "stray-popover";
            popover.popover = "manual";
            popover.style.cssText =
              "visibility:visible;inset:auto;left:300px;top:400px;width:160px;height:50px;background:green;margin:0";
            dock.append(button, popover);
            popover.showPopover();
          }),
        );
        yield* newSpace(window);
        yield* Effect.sleep("1 second");
        const hit = yield* promise(() =>
          page.evaluate(() =>
            ["stray", "stray-popover"].map((id) => {
              const box = document.getElementById(id)?.getBoundingClientRect();
              if (box === undefined) throw new Error(`no #${id}`);
              const { left, top, width, height } = box;
              const reached =
                document
                  .elementFromPoint(left + width / 2, top + height / 2)
                  ?.closest("#stray, #stray-popover")?.id ?? null;
              return [
                reached,
                document.getElementById(id)?.checkVisibility({ visibilityProperty: true }),
              ];
            }),
          ),
        );
        expect(hit).toEqual([
          [null, false],
          [null, false],
        ]);
      }).pipe(Effect.scoped),
    300_000,
  );
});
