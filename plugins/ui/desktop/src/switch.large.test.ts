// @effect-diagnostics globalTimers:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, type Window } from "../test/electron.ts";
import { layerBounds, layerPageOf, savedHosts, shownHomes, writeHostsFile } from "../test/hosts.ts";
import { launch, promise } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";

// Two running picos that the window lists, the first shown, with the names of the prototype.
const twoHosts = Effect.gen(function* () {
  const a = yield* picoHomeWith();
  const b = yield* picoHomeWith();
  yield* startDaemon(a);
  yield* startDaemon(b);
  const userData = yield* tempDir;
  writeHostsFile(
    userData,
    [
      { home: a.home, name: "Harbor" },
      { home: b.home, name: "Harbor/pico-dev" },
    ],
    a.home,
  );
  const window = yield* launch(a.home, userData);
  yield* promise(() => window.page.locator(".pico-bar").waitFor({ timeout: 30_000 }));
  return { a, b, window, userData };
});

// A field that the test adds to the page of a host and types into, so that the page has a draft of its own to lose.
const draft = (window: Window) => window.page.locator("#switch-draft");
const addDraft = (window: Window) =>
  window.page.evaluate(() => {
    const field = document.createElement("textarea");
    field.id = "switch-draft";
    document.body.append(field);
    field.focus();
  });

// The app's menu, as a person uses it.
const chooseRow = async (window: Window, index: number) => {
  const page = layerPageOf(window);
  if (page === undefined) throw new Error("no app page");
  await page.locator("button.hosts-button").click();
  await page.getByRole("menuitemradio").nth(index).click();
};

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("a window that keeps two hosts", (it) => {
  it.effect(
    "keeps the page, the draft and the focus of a host through a switch to another and back, without loading it again",
    () =>
      Effect.gen(function* () {
        const { a, b, window } = yield* twoHosts;
        const first = window.page;
        yield* promise(async () => {
          await addDraft(window);
          await draft(window).fill("half a sentence");
          await first.evaluate(() => Object.assign(globalThis, { marked: true }));
          await chooseRow(window, 1);
          await expect.poll(() => shownHomes(window), { timeout: 30_000 }).toEqual([b.home]);
          // Playwright makes the pages of a window that is never shown run as visible, so the state is read only where
          // the window is shown.
          if (process.platform === "linux")
            await expect
              .poll(() => first.evaluate(() => document.visibilityState), { timeout: 10_000 })
              .toBe("hidden");
          await chooseRow(window, 0);
          await expect.poll(() => shownHomes(window), { timeout: 30_000 }).toEqual([a.home]);
          expect(await first.evaluate(() => "marked" in globalThis)).toBe(true);
          expect(await draft(window).inputValue()).toBe("half a sentence");
          await expect
            .poll(() => first.evaluate(() => document.activeElement?.id), { timeout: 10_000 })
            .toBe("switch-draft");
          expect(await first.evaluate(() => document.visibilityState)).toBe("visible");
        });
      }),
    180_000,
  );
});
