// A user's plugin whose UI module loads only when the test says so, and what a person sees while the window
// waits for it: the first plugins are shown 500 ms after the start, and the late one joins in a second list.
import type { Locator } from "playwright";
import type { Window } from "./electron.ts";
import * as Effect from "effect/Effect";
import { mod, plus, press } from "./keys-home.ts";
import { promise } from "./layout-window.ts";
import { tabBox } from "./new-tab-box.ts";
import { panel } from "./user-plugins.ts";

// A bar item, a tab and a command of me/late, which the window shows once it has loaded. It loads when the
// test calls releaseLate, or after 8 s, as the window gives up on a plugin that takes 10 s.
export const lateFiles = panel("late", {
  imports: `await new Promise<void>((done) => {
  Reflect.set(globalThis, "releaseLate", done);
  setTimeout(done, 8000);
});`,
  contributes: `bar: [Panel],
  commands: [{ id: "me/late/hello", label: "Late hello", run: Effect.succeed(null) }],`,
});

const watching = () => {
  let last = "";
  Reflect.set(window, "changedAt", performance.now());
  window.setInterval(() => {
    const now = [...document.querySelectorAll("dialog")]
      .map((each) => each.getAttribute("aria-label"))
      .join();
    if (now !== last) Reflect.set(window, "changedAt", performance.now());
    last = now;
  }, 5);
};

// Presses a key until its box opens, which it does once the first list of plugins has mounted the box, and
// no swap of a root that a late plugin brings is under way. A press before shows the dropdown or does nothing.
export const pressUntilOpen = (window: Window, key: string, box: Locator) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 60; tries++) {
      yield* press(window, key);
      const opened = yield* promise(() =>
        box.waitFor({ timeout: 500 }).then(
          () => true,
          () => false,
        ),
      );
      if (opened) return;
      yield* press(window, "Escape");
    }
    return yield* Effect.die(`${key} never opened its box`);
  });

// Waits until the box answers, and closes it.
export const boxReady = (window: Window) =>
  Effect.gen(function* () {
    yield* pressUntilOpen(window, mod("t"), tabBox(window));
    yield* press(window, "Escape");
    yield* promise(() => tabBox(window).waitFor({ state: "hidden" }));
  });

// Waits until the dialogs of the bar have been still for 1.5 s, so that only the late plugin is left to come.
export const untilStill = ({ page }: Window) =>
  promise(async () => {
    await page.locator("[data-tab='bar:pico/keys-ui/bar'] dialog").waitFor({ state: "attached" });
    await page.evaluate(watching);
    await page.waitForFunction(
      () => performance.now() - Reflect.get(window, "changedAt") > 1500,
      undefined,
      { polling: 100 },
    );
  });

// Lets the late plugin load, and after delay ms presses what way names, the way a person does.
export const releaseThen = ({ page }: Window, way: "plus" | "mod+t" | "mod+k", delay: number) =>
  promise(() =>
    page.evaluate(
      (args) => {
        Reflect.get(window, "releaseLate")();
        window.setTimeout(() => {
          if (args.way === "plus")
            document.querySelector<HTMLElement>("[aria-label='Open a tab']")?.click();
          else
            document.dispatchEvent(
              new KeyboardEvent("keydown", {
                key: args.way === "mod+t" ? "t" : "k",
                ctrlKey: true,
                bubbles: true,
              }),
            );
        }, args.delay);
      },
      { way, delay },
    ),
  );

export const release = ({ page }: Window) =>
  promise(() => page.evaluate(() => Reflect.get(window, "releaseLate")()));

// Whether the bar shows the late plugin's item, which appears with the second list.
export const lateInBar = ({ page }: Window) =>
  promise(() =>
    page
      .locator(".pico-bar-end")
      .getByRole("region", { name: "late" })
      .waitFor({ timeout: 10_000 })
      .then(() => true),
  );

// How many dialogs of the late plugin the bar shows: none until the second list.
export const lateCount = ({ page }: Window) =>
  promise(() => page.locator(".pico-bar-end").getByRole("region", { name: "late" }).count());

// Starts to record every way the open dialog can be lost: the dialog or an element around it taken out of
// the document (also when put back at once), the field losing its focus, and the dialog no longer modal.
export const recordLoss = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => {
      const dialog = document.querySelector("dialog[open]");
      const field = dialog?.querySelector("input");
      const lost: Array<string> = [];
      Reflect.set(window, "lost", lost);
      field?.addEventListener("blur", () => lost.push("the field lost its focus"));
      new MutationObserver((records) => {
        for (const record of records)
          for (const node of record.removedNodes)
            if (dialog !== null && node.contains(dialog)) lost.push("the dialog was taken out");
        if (dialog?.isConnected && !dialog.matches(":modal")) lost.push("the dialog is not modal");
      }).observe(document, { subtree: true, childList: true, attributes: true });
    }),
  );

export const lossSoFar = ({ page }: Window) =>
  promise(() => page.evaluate((): Array<string> => Reflect.get(window, "lost")));

// Types with real key presses, one each `delay` ms, into the focused field.
export const typeKeys = ({ page }: Window, text: string, delay: number) =>
  promise(() => page.keyboard.type(text, { delay }));

// Lets the late plugin load, and after delay ms clicks the + of a Panel with the real mouse.
export const releaseThenMouse = (window: Window, delay: number) =>
  Effect.gen(function* () {
    const box = yield* promise(() => plus(window).boundingBox());
    if (box === null) return yield* Effect.die("the + has no box");
    yield* release(window);
    yield* Effect.sleep(`${delay} millis`);
    yield* promise(() => window.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2));
  });
