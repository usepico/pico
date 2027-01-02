import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
import { BuiltApp } from "../test/electron.ts";
import { promise, resize, settled } from "../test/layout-window.ts";
import { touch } from "../test/reply-footer-entries.ts";
import { conversationOf, openSession, RewindHarbor, tap, userRow } from "../test/rewind-home.ts";
import {
  bottomFieldOf,
  editFieldOf,
  pressEdit,
  reply,
  shape,
  shot,
  untilShape,
  user,
} from "../test/edit-versions.ts";

layer(Layer.mergeAll(BuiltApp.layer, RewindHarbor.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("the tray, touch and keyboard while a message is edited", (it) => {
  it.effect(
    "keeps the tray once, at the bottom, with 1, 3 and 6 jobs, wide and at phone width, while an edit is open (acceptance 12)",
    () =>
      Effect.gen(function* () {
        const { window, script, turn, session, project } = yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        const tray = page.locator('section[aria-label="Running jobs"]');
        let started = 0;
        const startJobs = (count: number) =>
          Effect.gen(function* () {
            for (; started < count; started++)
              yield* script("pico/shell/run", {
                command: "sleep 120",
                title: `Job ${started + 1}`,
                cwd: project,
                session,
              });
          });
        const atBottom = Effect.gen(function* () {
          yield* settled(
            promise(() => tray.count()),
            (count) => count === 1,
            "30 seconds",
          );
          const box = yield* promise(() => tray.boundingBox());
          const height = yield* promise(() =>
            page.evaluate(() => (globalThis as unknown as { innerHeight: number }).innerHeight),
          );
          expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(height + 1);
          expect(
            yield* promise(() =>
              page.locator('[data-slot] section[aria-label="Running jobs"]').count(),
            ),
          ).toBe(0);
        });
        for (const width of [1100, 390]) {
          yield* resize(window, width, 800);
          for (const count of [1, 3, 6]) {
            yield* startJobs(count);
            yield* atBottom;
            yield* shot(window, `12-tray-${width}-${count}`);
            yield* pressEdit(window, conversation, "A");
            yield* atBottom;
            yield* promise(() => page.keyboard.press("Escape"));
            yield* settled(
              promise(() => editFieldOf(window).count()),
              (c) => c === 0,
            );
          }
        }
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keeps touch targets at 40 px, turns nothing on a sideways drag, and keeps the field in view when the window is short (acceptance 13)",
    () =>
      Effect.gen(function* () {
        const { window, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* turn("B");
        yield* openSession(window, session);
        yield* touch(window);
        yield* resize(window, 390, 800);
        yield* settled(
          promise(() =>
            page.evaluate(() => (globalThis as unknown as { innerWidth: number }).innerWidth),
          ),
          (width) => width === 390,
        );
        const conversation = conversationOf(window);
        yield* tap(window, bottomFieldOf(window));
        yield* promise(() => page.keyboard.type("Then open a PR"));
        const edit = userRow(conversation, "B").getByTestId("rewind-ui/edit");
        const large = (locator: Locator) =>
          Effect.gen(function* () {
            const box = yield* promise(() => locator.boundingBox());
            expect(box?.height ?? 0).toBeGreaterThanOrEqual(40);
            expect(box?.width ?? 0).toBeGreaterThanOrEqual(40);
          });
        yield* large(edit);
        yield* tap(window, edit);
        yield* promise(() => editFieldOf(window).waitFor());
        yield* shot(window, "13-touch-editing");
        for (const id of [
          "rewind-ui/previous",
          "rewind-ui/next",
          "composer-ui/edit-discard",
          "composer-ui/edit-send",
          "composer-ui/kept-draft",
        ])
          yield* large(page.getByTestId(id));
        const before = yield* shape(conversation);
        // A sideways drag across the row turns nothing.
        yield* promise(async () => {
          const box = await conversation.boundingBox();
          const session = await page.context().newCDPSession(page);
          const y = (box?.y ?? 0) + 120;
          const x = (box?.x ?? 0) + 300;
          await session.send("Input.dispatchTouchEvent", {
            type: "touchStart",
            touchPoints: [{ x, y }],
          });
          for (const dx of [-40, -80, -120, -160])
            await session.send("Input.dispatchTouchEvent", {
              type: "touchMove",
              touchPoints: [{ x: x + dx, y }],
            });
          await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        });
        yield* Effect.sleep("500 millis");
        expect(yield* shape(conversation)).toStrictEqual(before);
        // The window shrinks as it does for an on-screen keyboard: the field stays inside it.
        yield* resize(window, 390, 560);
        yield* settled(
          promise(() =>
            page.evaluate(() => (globalThis as unknown as { innerHeight: number }).innerHeight),
          ),
          (height) => height <= 600,
        );
        const form = page.getByTestId("composer-ui/form");
        // Its foot is inside the window once the layout has followed the window's height.
        yield* settled(
          promise(async () => {
            const box = await form.boundingBox();
            const height = await page.evaluate(
              () => (globalThis as unknown as { innerHeight: number }).innerHeight,
            );
            return box !== null && box.y >= 0 && box.y + box.height <= height + 1;
          }),
          (inside) => inside,
          "15 seconds",
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "names every control, announces the turn, puts the focus where the design says, and draws no slide with reduced motion (acceptance 14)",
    () =>
      Effect.gen(function* () {
        const { window, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* turn("B");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        const focused = () =>
          promise(() =>
            page.evaluate(
              () =>
                (document.activeElement as HTMLElement | null)?.dataset["testid"] ??
                document.activeElement?.tagName ??
                "",
            ),
          );
        yield* pressEdit(window, conversation, "B");
        expect(yield* focused()).toBe("composer-ui/edit-field");
        const nameless = yield* promise(() =>
          page.evaluate(
            () =>
              [
                ...document.querySelectorAll(
                  '[data-slot] button, [data-testid="rewind-ui/pager"] button, [data-testid="composer-ui/kept-draft"]',
                ),
              ].filter(
                (button) =>
                  (button.getAttribute("aria-label") ?? button.textContent ?? "").trim() === "",
              ).length,
          ),
        );
        expect(nameless).toBe(0);
        const said = () => promise(() => page.getByTestId("rewind-ui/announcement").innerText());
        expect(yield* said()).toBe("Version 2 of 2, not sent");

        // The arrow keeps the focus, and hands it to the other arrow when it turns to the end.
        yield* promise(() => page.getByTestId("rewind-ui/previous").focus());
        yield* promise(() => page.keyboard.press("Enter"));
        yield* untilShape(conversation, [user("A"), reply("A"), user("B", "1/2"), reply("B")]);
        yield* settled(focused(), (id) => id === "rewind-ui/next");
        expect(yield* said()).toBe("Version 1 of 2");
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(focused(), (id) => id === "composer-ui/edit-field");
        expect(yield* said()).toBe("Version 2 of 2, not sent");

        // Discard gives the focus to Edit of the message, and leaving by the kept draft to the bottom field.
        yield* promise(() => page.keyboard.type(" again"));
        yield* promise(() => page.getByTestId("composer-ui/edit-discard").click());
        yield* settled(focused(), (id) => id === "rewind-ui/edit");
        yield* pressEdit(window, conversation, "B");
        yield* promise(() => page.keyboard.type(" more"));
        yield* promise(() => page.keyboard.press("Escape"));
        yield* settled(focused(), (id) => id === "rewind-ui/edit");
        // A draft at the bottom shows in the folded bar, and pressing it gives the focus to the bottom field.
        yield* promise(() => bottomFieldOf(window).click());
        yield* promise(() => page.keyboard.type("Then open a PR"));
        yield* pressEdit(window, conversation, "B");
        yield* promise(() => page.getByTestId("composer-ui/kept-draft").click());
        yield* settled(
          promise(() => bottomFieldOf(window).evaluate((e) => e === document.activeElement)),
          (on) => on,
        );

        // With reduced motion a turn draws no copy and no animation.
        yield* promise(() => page.emulateMedia({ reducedMotion: "reduce" }));
        yield* Effect.sleep("500 millis");
        yield* promise(() => page.getByTestId("rewind-ui/next").click());
        const moving = yield* promise(() =>
          page.evaluate(() => ({
            copies: document.querySelectorAll('[aria-hidden="true"][inert]').length,
            animations: document.getAnimations().filter((a) => a.playState === "running").length,
          })),
        );
        expect(moving).toStrictEqual({ copies: 0, animations: 0 });
      }).pipe(Effect.scoped),
    300_000,
  );
});
