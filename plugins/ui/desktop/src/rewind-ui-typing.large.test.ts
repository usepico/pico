// @effect-diagnostics globalTimers:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp, type Window } from "../test/electron.ts";
import { promise, settled } from "../test/layout-window.ts";
import { boxOf } from "../test/palette-home.ts";
import { typeInBox } from "../test/history-home.ts";
import { mod, press } from "../test/keys-home.ts";
import { conversationOf, openSession, RewindHarbor, userRow } from "../test/rewind-home.ts";
import { bottomFieldOf, editFieldOf, reply, untilShape, user } from "../test/edit-versions.ts";

const letters = "abcdefghij";

// How busy the renderer is while the keys arrive: nothing, or its work slowed four times, or a 20 ms loop every 25 ms.
const loads = {
  idle: { rate: 1, loop: false },
  throttled: { rate: 4, loop: true },
} as const;

layer(Layer.mergeAll(BuiltApp.layer, RewindHarbor.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("typing right after a press that opens an edit", (it) => {
  for (const [name, load] of Object.entries(loads))
    it.effect(
      `puts ten letters typed with no delay after Edit, and after the arrow to an edit, at the end of the text of the edit and nowhere else (${name} renderer)`,
      () =>
        Effect.gen(function* () {
          const { window, turn, session } = yield* RewindHarbor.start();
          const { page } = window;
          yield* turn("A");
          yield* turn("B");
          yield* openSession(window, session);
          const conversation = conversationOf(window);
          yield* untilShape(conversation, [user("A"), reply("A"), user("B"), reply("B")]);
          const bottom = bottomFieldOf(window);
          const edit = editFieldOf(window);
          yield* promise(() => bottom.click());
          yield* promise(() => page.keyboard.type("kept"));
          const cdp = yield* promise(() => page.context().newCDPSession(page));
          yield* promise(() => cdp.send("Emulation.setCPUThrottlingRate", { rate: load.rate }));
          if (load.loop)
            yield* promise(() =>
              page.evaluate(() => {
                const busy = () => {
                  const end = performance.now() + 20;
                  while (performance.now() < end);
                  setTimeout(busy, 5);
                };
                busy();
              }),
            );
          const typed = Effect.gen(function* () {
            yield* promise(() => page.keyboard.type(letters, { delay: 0 }));
            yield* settled(
              promise(() => edit.innerText()),
              (text) => text === `B${letters}`,
            );
            expect(
              yield* promise(() => page.getByTestId("composer-ui/kept-draft").innerText()),
            ).toBe("Draft: kept");
          });

          // Edit.
          yield* promise(() => userRow(conversation, "B").hover());
          yield* promise(() => userRow(conversation, "B").getByTestId("rewind-ui/edit").click());
          yield* typed;

          // Leave the edit by the arrow, and come back to it by the other one.
          yield* promise(() => page.getByTestId("rewind-ui/previous").click());
          yield* untilShape(conversation, [user("A"), reply("A"), user("B", "1/2"), reply("B")]);
          yield* promise(() => page.getByTestId("rewind-ui/next").click());
          yield* settled(
            promise(() => edit.count()),
            (count) => count === 1,
          );
          yield* promise(() => page.keyboard.type("k", { delay: 0 }));
          yield* settled(
            promise(() => edit.innerText()),
            (text) => text === `B${letters}k`,
          );
          expect(yield* promise(() => bottom.innerText())).toBe("kept");
        }).pipe(Effect.scoped),
      300_000,
    );

  const leaves = {
    Send: (window: Window) =>
      promise(() => window.page.getByTestId("composer-ui/edit-send").click()),
    "Enter in the edit": (window: Window) => promise(() => window.page.keyboard.press("Enter")),
    "the kept draft": (window: Window) =>
      promise(() => window.page.getByTestId("composer-ui/kept-draft").click()),
  } as const;

  for (const [name, load] of Object.entries(loads))
    for (const [leave, act] of Object.entries(leaves))
      it.effect(
        `puts ten letters typed with no delay after ${leave} at the end of the draft at the bottom, and nowhere else (${name} renderer)`,
        () =>
          Effect.gen(function* () {
            const { window, turn, session } = yield* RewindHarbor.start();
            const { page } = window;
            yield* turn("A");
            yield* turn("B");
            yield* openSession(window, session);
            const conversation = conversationOf(window);
            yield* untilShape(conversation, [user("A"), reply("A"), user("B"), reply("B")]);
            const bottom = bottomFieldOf(window);
            yield* promise(() => bottom.click());
            yield* promise(() => page.keyboard.type("kept"));
            yield* promise(() => userRow(conversation, "B").hover());
            yield* promise(() => userRow(conversation, "B").getByTestId("rewind-ui/edit").click());
            yield* settled(
              promise(() => editFieldOf(window).evaluate((e) => e === document.activeElement)),
              (focused) => focused,
            );
            if (leave === "Send" || leave === "Enter in the edit")
              yield* promise(() => page.keyboard.type("x"));
            const cdp = yield* promise(() => page.context().newCDPSession(page));
            yield* promise(() => cdp.send("Emulation.setCPUThrottlingRate", { rate: load.rate }));
            if (load.loop)
              yield* promise(() =>
                page.evaluate(() => {
                  const busy = () => {
                    const end = performance.now() + 20;
                    while (performance.now() < end);
                    setTimeout(busy, 5);
                  };
                  busy();
                }),
              );
            yield* act(window);
            yield* promise(() => page.keyboard.type(letters, { delay: 0 }));
            yield* settled(
              promise(() => bottom.innerText()),
              (text) => text === `kept${letters}`,
            );
            expect(yield* promise(() => bottom.innerText())).toBe(`kept${letters}`);
          }).pipe(Effect.scoped),
        300_000,
      );

  it.effect(
    "puts the caret of the draft at the bottom back at its end in the task of the press on the kept draft",
    () =>
      Effect.gen(function* () {
        const { window, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* turn("B");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        yield* untilShape(conversation, [user("A"), reply("A"), user("B"), reply("B")]);
        yield* promise(() => bottomFieldOf(window).click());
        yield* promise(() => page.keyboard.type("kept"));
        yield* promise(() => userRow(conversation, "B").hover());
        yield* promise(() => userRow(conversation, "B").getByTestId("rewind-ui/edit").click());
        yield* settled(
          promise(() => editFieldOf(window).evaluate((e) => e === document.activeElement)),
          (focused) => focused,
        );
        const state = yield* promise(() =>
          page.evaluate(async () => {
            document.querySelector<HTMLElement>('[data-testid="composer-ui/kept-draft"]')?.click();
            for (let n = 0; n < 100; n++) await Promise.resolve();
            const selection = getSelection();
            return {
              active: document.activeElement?.getAttribute("data-testid") ?? null,
              offset: selection?.isCollapsed === true ? selection.anchorOffset : -1,
            };
          }),
        );
        expect(state).toStrictEqual({ active: "composer-ui/field", offset: 4 });
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "puts ten letters typed with no delay once the edit of Edit last message of Mod+K is drawn into the edit, after its text",
    () =>
      Effect.gen(function* () {
        const { window, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* turn("B");
        yield* openSession(window, session);
        yield* untilShape(conversationOf(window), [user("A"), reply("A"), user("B"), reply("B")]);
        yield* press(window, mod("k"));
        yield* promise(() => boxOf(window).waitFor());
        yield* typeInBox(window, "Edit last");
        yield* promise(() =>
          boxOf(window).getByRole("option").filter({ hasText: "Edit last message" }).click(),
        );
        const edit = editFieldOf(window);
        yield* promise(() => edit.waitFor());
        yield* promise(() => page.keyboard.type(letters, { delay: 0 }));
        yield* settled(
          promise(() => edit.innerText()),
          (text) => text === `B${letters}`,
        );
        expect(yield* promise(() => bottomFieldOf(window).innerText())).toBe("");
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keeps the text of the message where it is, at full opacity, in every frame of an Edit",
    () =>
      Effect.gen(function* () {
        const { window, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* turn("B");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        yield* untilShape(conversation, [user("A"), reply("A"), user("B"), reply("B")]);
        yield* promise(() => userRow(conversation, "B").hover());
        yield* promise(() =>
          page.evaluate(() => {
            const frames: Array<{ left: number; top: number; opacity: number; moving: number }> =
              [];
            (window as unknown as { __frames: typeof frames }).__frames = frames;
            const bubbleOf = () =>
              [
                ...document.querySelectorAll<HTMLElement>(
                  '[data-testid="conversation-ui/row"][data-type$="/user"] [aria-label="User"]',
                ),
              ].at(-1);
            const until = performance.now() + 900;
            const tick = () => {
              const text = bubbleOf();
              if (text !== undefined) {
                const box = text.getBoundingClientRect();
                frames.push({
                  left: box.left,
                  top: box.top,
                  opacity: Number(getComputedStyle(text).opacity),
                  // The bubble's own fill to outline is a CSS animation; a slide is one made with element.animate.
                  moving: text
                    .getAnimations({ subtree: true })
                    .filter((one) => one.constructor.name === "Animation").length,
                });
              }
              if (performance.now() < until) requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          }),
        );
        const before = yield* promise(() =>
          page.evaluate(() => {
            const text = [
              ...document.querySelectorAll<HTMLElement>(
                '[data-testid="conversation-ui/row"][data-type$="/user"] [aria-label="User"]',
              ),
            ].at(-1);
            const box = text?.getBoundingClientRect();
            return { left: box?.left ?? 0, top: box?.top ?? 0 };
          }),
        );
        yield* promise(() => userRow(conversation, "B").getByTestId("rewind-ui/edit").click());
        yield* promise(() => editFieldOf(window).waitFor());
        yield* promise(() => page.waitForTimeout(1000));
        const frames = yield* promise(() =>
          page.evaluate(
            () =>
              (
                window as unknown as {
                  __frames: Array<{ left: number; top: number; opacity: number; moving: number }>;
                }
              ).__frames,
          ),
        );
        expect(frames.length).toBeGreaterThan(20);
        for (const frame of frames) {
          expect(Math.abs(frame.left - before.left)).toBeLessThan(1);
          expect(Math.abs(frame.top - before.top)).toBeLessThan(1);
          expect(frame.opacity).toBe(1);
          expect(frame.moving).toBe(0);
        }
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "never shows a row under the edit, in any frame of Edit, of the arrow away from it and of the arrow back",
    () =>
      Effect.gen(function* () {
        const { window, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* turn("B");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        yield* untilShape(conversation, [user("A"), reply("A"), user("B"), reply("B")]);
        yield* promise(() => userRow(conversation, "B").hover());
        yield* promise(() =>
          page.evaluate(() => {
            const seen: Array<number> = ((window as unknown as { __under: Array<number> }).__under =
              []);
            const tick = () => {
              const slot = document.querySelector("[data-slot]")?.closest("li");
              let under = 0;
              for (let next = slot?.nextElementSibling; next; next = next.nextElementSibling)
                if (getComputedStyle(next).display !== "none") under += 1;
              seen.push(under);
              requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          }),
        );
        yield* promise(() => userRow(conversation, "B").getByTestId("rewind-ui/edit").click());
        yield* promise(() => editFieldOf(window).waitFor());
        yield* promise(() => page.getByTestId("rewind-ui/previous").click());
        yield* untilShape(conversation, [user("A"), reply("A"), user("B", "1/2"), reply("B")]);
        yield* promise(() => page.getByTestId("rewind-ui/next").click());
        yield* promise(() => editFieldOf(window).waitFor());
        yield* promise(() => page.waitForTimeout(500));
        const seen = yield* promise(() =>
          page.evaluate(() => (window as unknown as { __under: Array<number> }).__under),
        );
        expect(seen.length).toBeGreaterThan(20);
        expect(Math.max(...seen)).toBe(0);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "has the edit focused with the caret after its text once the microtasks of the click on Edit have run",
    () =>
      Effect.gen(function* () {
        const { window, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* turn("B");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        yield* untilShape(conversation, [user("A"), reply("A"), user("B"), reply("B")]);
        yield* promise(() => userRow(conversation, "B").hover());
        const state = yield* promise(() =>
          page.evaluate(async () => {
            const buttons = document.querySelectorAll<HTMLElement>(
              '[data-testid="rewind-ui/edit"]',
            );
            buttons[buttons.length - 1]?.click();
            for (let n = 0; n < 100; n++) await Promise.resolve();
            const active = document.activeElement;
            const selection = getSelection();
            return {
              active: active?.getAttribute("data-testid") ?? null,
              offset: selection?.isCollapsed === true ? selection.anchorOffset : -1,
              length: active?.textContent?.length ?? -2,
            };
          }),
        );
        expect(state).toStrictEqual({ active: "composer-ui/edit-field", offset: 1, length: 1 });
      }).pipe(Effect.scoped),
    300_000,
  );
});
