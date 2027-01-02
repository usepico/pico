import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp, quit } from "../test/electron.ts";
import { panels, promise, sessionRow, settled } from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";
import {
  append,
  belowView,
  s1,
  scrollerOf,
  scrollToSeq,
  scrollUp,
  seqBefore,
  setup,
  topOfSeq,
  turns,
} from "../test/conversation-places-window.ts";

const markOf = (window: Parameters<typeof scrollerOf>[0]) =>
  promise(() =>
    sessionRow(window, s1).evaluateAll((openers) =>
      openers.map((opener) => opener.getAttribute("data-mark")).join(","),
    ),
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a conversation whose kept place changed while the window was closed", (it) => {
  it.effect(
    "stands at the nearest earlier row when the kept row was rewound away, and at the end when none is earlier",
    () =>
      Effect.gen(function* () {
        const ctx = yield* setup;
        const left = yield* scrollUp(ctx.window, 900);
        const earlier = yield* seqBefore(ctx.window, left.seq);
        expect(earlier).not.toBeNull();
        yield* Effect.sleep("600 millis");
        yield* quit(ctx.window);
        yield* ctx.script("pico/transcript/write", {
          session: s1,
          entries: [{ kind: "rewind", data: { after: left.seq - 1 } }],
        });
        yield* append(ctx, turns, 1);
        const started = Date.now();
        const window = yield* ctx.launch();
        yield* settled(panels(window), (shown) => shown.length === 2, "20 seconds");
        yield* promise(() => scrollerOf(window).getByText("Answer 0", { exact: true }).waitFor());
        yield* settled(topOfSeq(window, earlier ?? 0), (top) => Math.abs(top) <= 2, "20 seconds");
        expect(Date.now() - started).toBeLessThan(9_000);
        yield* Effect.sleep("500 millis");
        expect(Math.abs(yield* topOfSeq(window, earlier ?? 0))).toBeLessThanOrEqual(2);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "opens at the end when the kept row was rewound away and no row is before it",
    () =>
      Effect.gen(function* () {
        const ctx = yield* setup;
        const left = yield* scrollToSeq(ctx.window, 1);
        yield* Effect.sleep("600 millis");
        yield* quit(ctx.window);
        yield* ctx.script("pico/transcript/write", {
          session: s1,
          entries: [{ kind: "rewind", data: { after: left.seq - 1 } }],
        });
        yield* append(ctx, turns, 5);
        const window = yield* ctx.launch();
        yield* settled(panels(window), (shown) => shown.length === 2, "20 seconds");
        yield* promise(() =>
          scrollerOf(window)
            .getByText(`Answer ${turns + 4}`, { exact: true })
            .waitFor(),
        );
        yield* settled(
          promise(() => scrollerOf(window).getAttribute("data-arriving")),
          (waiting) => waiting === null,
          "3 seconds",
        );
        yield* settled(belowView(window), (below) => below <= 1, "20 seconds");
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "does not mark the messages that came while the window was closed as read when it opens 900 px up",
    () =>
      Effect.gen(function* () {
        const ctx = yield* setup;
        const left = yield* scrollUp(ctx.window, 900);
        yield* Effect.sleep("600 millis");
        yield* quit(ctx.window);
        yield* append(ctx, turns, 5);
        const window = yield* ctx.launch();
        yield* settled(panels(window), (shown) => shown.length === 2, "20 seconds");
        yield* promise(() =>
          scrollerOf(window)
            .getByText(`Answer ${turns + 4}`, { exact: true })
            .waitFor(),
        );
        yield* settled(
          topOfSeq(window, left.seq),
          (top) => Math.abs(top - left.top) <= 2,
          "20 seconds",
        );
        yield* Effect.sleep("2 seconds");
        expect(yield* markOf(window)).toMatch(/^unread(,unread)*$/u);
        expect(yield* belowView(window)).toBeGreaterThan(100);
      }).pipe(Effect.scoped),
    400_000,
  );
});
