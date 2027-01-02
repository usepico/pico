import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, shownOnLinux } from "../test/electron.ts";
import { launch, promise } from "../test/layout-window.ts";
import {
  chooseModel,
  chooseWorkspace,
  newPage,
  pressNew,
  showSidebarTree,
  twoWorkspaces,
  typeMessage,
} from "../test/new-session.ts";
import { FirstParty, replyTo } from "../test/pico.ts";

// The top of the message field on each animation frame after the first send, until it has moved and then rested for 30 frames (at most 10 seconds), with
// whether it is still the element and the focus it was.
const sendAndWatch = (window: Parameters<typeof newPage>[0], reduced: boolean) =>
  promise(async () => {
    const { page } = window;
    await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
    const { field } = newPage(window);
    await field.evaluate((element) => {
      (element as HTMLElement & { marked?: boolean }).marked = true;
    });
    await page.waitForTimeout(500);
    const before = await field.evaluate(
      (element) => element.closest("form")?.getBoundingClientRect().top ?? -1,
    );
    const watching = page.evaluate(
      () =>
        new Promise<{ tops: ReadonlyArray<number>; animated: ReadonlyArray<boolean> }>(
          (resolve) => {
            const tops: Array<number> = [];
            const animated: Array<boolean> = [];
            const start = performance.now();
            let rested = 0;
            const frame = () => {
              const form = document.querySelector("[data-message-field]")?.closest("form");
              const top = form?.getBoundingClientRect().top ?? -1;
              const last = tops.at(-1);
              const moved = tops.some((each) => Math.abs(each - (tops[0] ?? each)) > 1);
              rested = last !== undefined && Math.abs(top - last) < 0.5 ? rested + 1 : 0;
              tops.push(top);
              animated.push(
                form !== undefined &&
                  form !== null &&
                  (getComputedStyle(form).transform !== "none" || form.getAnimations().length > 0),
              );
              if ((moved && rested >= 30) || performance.now() - start > 10_000)
                resolve({ tops, animated });
              else requestAnimationFrame(frame);
            };
            requestAnimationFrame(frame);
          },
        ),
    );
    await field.press("Enter");
    const { tops, animated } = await watching;
    const kept = await page.evaluate(() => {
      const field = document.querySelector("[data-message-field]") as
        | (HTMLElement & { marked?: boolean })
        | null;
      return { marked: field?.marked === true, focused: document.activeElement === field };
    });
    return { tops, animated, before, ...kept };
  });

const sendFromNewPage = (reduced: boolean, workspace?: string) =>
  Effect.gen(function* () {
    const { home, script } = yield* twoWorkspaces;
    if (workspace !== undefined) {
      yield* script("pico/workspaces/create", { name: workspace, projects: [`${home.dir}/long`] });
    }
    const window = yield* launch(home.home, yield* tempDir);
    yield* shownOnLinux(window);
    yield* showSidebarTree(window);
    yield* pressNew(window);
    yield* chooseModel(window, "fable");
    yield* typeMessage(window, "hello");
    if (workspace !== undefined) yield* chooseWorkspace(window, workspace);
    const watched = yield* sendAndWatch(window, reduced);
    yield* promise(() => window.page.getByText(replyTo("hello")).waitFor());
    return watched;
  }).pipe(Effect.scoped);

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the first message of a new session, sent from the middle of the Panel", (it) => {
  it.effect(
    "slides the message field down from where it stood, never above it, and keeps its element and focus",
    () =>
      Effect.gen(function* () {
        const { tops, before, marked, focused } = yield* sendFromNewPage(false);
        const start = tops[0] ?? 0;
        const end = tops.at(-1) ?? 0;
        expect(end - start).toBeGreaterThan(50);
        expect(Math.min(...tops)).toBeGreaterThanOrEqual(before - 1);
        const falling = tops.every(
          (top, index) => index === 0 || top >= (tops[index - 1] ?? 0) - 1,
        );
        expect(falling).toBe(true);
        const places = new Set(
          tops.filter((top) => top > start + 1 && top < end - 1).map((top) => Math.round(top)),
        );
        expect(places.size).toBeGreaterThanOrEqual(3);
        expect([marked, focused]).toStrictEqual([true, true]);
      }),
    180_000,
  );

  it.effect(
    "goes straight to the bottom under reduced motion",
    () =>
      Effect.gen(function* () {
        const { tops, animated, marked, focused } = yield* sendFromNewPage(true);
        const start = tops[0] ?? 0;
        const end = tops.at(-1) ?? 0;
        expect(end - start).toBeGreaterThan(50);
        expect(animated.some(Boolean)).toBe(false);
        expect([marked, focused]).toStrictEqual([true, true]);
      }),
    180_000,
  );

  it.effect(
    "starts from where the field stood when a long workspace name wrapped the heading",
    () =>
      Effect.gen(function* () {
        const { tops, before, marked, focused } = yield* sendFromNewPage(
          false,
          "a very long workspace name that wraps the heading of the blank page onto a second line",
        );
        expect(Math.min(...tops)).toBeGreaterThanOrEqual(before - 1);
        expect((tops.at(-1) ?? 0) - before).toBeGreaterThan(50);
        expect([marked, focused]).toStrictEqual([true, true]);
      }),
    180_000,
  );
});
