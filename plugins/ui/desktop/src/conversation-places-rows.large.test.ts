// @effect-diagnostics globalTimers:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import { promise, resize } from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";
import {
  keyedShownAt,
  putKeyedRowAt,
  putTextAt,
  reload,
  replySeq,
  rowsListing,
  scrollerOf,
  scrollToSeq,
  setupPages,
  setupSplit,
  textShownAt,
  topOfText,
} from "../test/conversation-places-window.ts";

const lines = [
  "After the picture 5",
  "Reader same-row picture",
  "Reader grown page",
  "Reader below tall",
];

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("the row a conversation place names", (it) => {
  it.effect(
    "comes back in the last text of a reply with a tool call between its texts, and in its steps row",
    () =>
      Effect.gen(function* () {
        const ctx = yield* setupSplit;
        const seq = yield* replySeq(ctx, "Split 6 begins.");
        yield* scrollToSeq(ctx.window, seq);
        const rows = yield* rowsListing(ctx.window, seq);
        expect(rows.map(({ type }) => type)).toStrictEqual([
          "pico/conversation-ui/assistant",
          "pico/conversation-ui/steps",
          "pico/conversation-ui/assistant",
        ]);
        expect(rows[2]?.key).toBe(`${seq}:2`);
        for (const key of [rows[2]?.key ?? "", rows[1]?.key ?? ""]) {
          const left = yield* putKeyedRowAt(ctx.window, key, 10);
          expect(left.key).toBe(key);
          yield* Effect.sleep("600 millis");
          for (let round = 0; round < 3; round++) {
            yield* reload(ctx.window);
            yield* keyedShownAt(ctx.window, left);
          }
        }
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "keeps the text the reader stands at while a picture or a page above it loads late, in an earlier row and in the same row, also when the place was kept after it had loaded",
    () =>
      Effect.gen(function* () {
        const { window } = yield* setupPages;
        for (const line of lines) {
          yield* putTextAt(window, line, 40);
          yield* Effect.sleep("3 seconds");
          const at = yield* putTextAt(window, line, 40);
          expect(Math.abs(at - 40)).toBeLessThanOrEqual(2);
          yield* Effect.sleep("600 millis");
          for (let round = 0; round < 3; round++) {
            yield* reload(window);
            yield* textShownAt(window, line, at);
          }
        }
      }).pipe(Effect.scoped),
    600_000,
  );

  for (const line of ["Reader grown page", "Reader below tall"])
    it.effect(
      `puts the reader back at "${line}" in each of 20 reloads`,
      () =>
        Effect.gen(function* () {
          const { window } = yield* setupPages;
          yield* putTextAt(window, line, 40);
          yield* Effect.sleep("3 seconds");
          const at = yield* putTextAt(window, line, 40);
          yield* Effect.sleep("600 millis");
          for (let round = 0; round < 20; round++) {
            yield* reload(window);
            yield* textShownAt(window, line, at);
          }
        }).pipe(Effect.scoped),
      600_000,
    );

  it.effect(
    "lets a scroll that no wheel of this window announced end the hold: a wheel over a page that does not scroll, Page Up and Home",
    () =>
      Effect.gen(function* () {
        const { window } = yield* setupPages;
        const line = "Reader grown page";
        yield* putTextAt(window, line, 40);
        yield* Effect.sleep("3 seconds");
        const at = yield* putTextAt(window, line, 40);
        yield* Effect.sleep("600 millis");
        const size = yield* promise(() =>
          window.page.evaluate(() => ({ width: innerWidth, height: innerHeight })),
        );
        const nudge = Effect.gen(function* () {
          yield* resize(window, size.width - 10, size.height);
          yield* Effect.sleep("700 millis");
          yield* resize(window, size.width, size.height);
          yield* Effect.sleep("1 second");
        });
        // A key scrolls what has the focus, and a click on the conversation would end the hold by itself.
        const pressed = (key: string) =>
          promise(async () => {
            await scrollerOf(window).evaluate((scroller) => {
              scroller.setAttribute("tabindex", "-1");
              scroller.focus({ preventScroll: true });
            });
            await window.page.keyboard.press(key);
          });
        const moves: ReadonlyArray<readonly [string, Effect.Effect<void, unknown, never>]> = [
          [
            "a wheel over the page",
            promise(async () => {
              const box = await scrollerOf(window).boundingBox();
              if (box === null) throw new Error("the conversation has no box");
              await window.page.mouse.move(box.x + box.width / 2, box.y + box.height - 120);
              await window.page.mouse.wheel(0, 400);
            }),
          ],
          ["Page Up", pressed("PageUp")],
          ["Home", pressed("Home")],
        ];
        for (const [name, move] of moves) {
          yield* putTextAt(window, line, 40);
          yield* Effect.sleep("1 second");
          yield* reload(window);
          yield* textShownAt(window, line, at);
          yield* move;
          yield* Effect.sleep("700 millis");
          const moved = yield* topOfText(window, line);
          yield* nudge;
          const after = yield* topOfText(window, line);
          yield* Effect.log(`${name}: ${at} -> ${moved} -> ${after}`);
          expect(Math.abs(moved - at), `${name} moved the view`).toBeGreaterThan(60);
          expect(Math.abs(after - moved), `${name} was pulled back`).toBeLessThanOrEqual(60);
        }
      }).pipe(Effect.scoped),
    600_000,
  );
});
