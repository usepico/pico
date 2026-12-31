import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import { vi } from "vitest";
import { BuiltApp } from "../test/electron.ts";
import {
  anchor,
  anchorTop,
  atTheEnd,
  hidden,
  jumpTick,
  rowShown,
  sampling,
  sendFrom,
  shown,
  typed,
  view,
  wheel,
} from "../test/jump-to-latest.ts";
import { resizedTo, settled, promise } from "../test/layout-window.ts";
import { long, look, open, railHome } from "../test/message-rail.ts";
import { FirstParty } from "../test/pico.ts";

vi.setConfig({ testTimeout: 300_000 });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("sending a message from the conversation's field in the desktop window", (it) => {
  it.effect(
    "takes the view to the end when the person sends from the message field, by Enter or by the Send button, and moves nothing when it was at the end",
    () =>
      Effect.gen(function* () {
        const { window, page } = yield* railHome();
        yield* open(window, long);
        yield* resizedTo(window, 1400, 900);
        yield* settled(look(page), (now) => now.ticks === 35, "60 seconds");

        yield* jumpTick(page, 1);
        yield* settled(view(page), (now) => now.scrollTop < -2000 && shown(now));
        yield* sendFrom(page, "First from the top", "enter");
        yield* atTheEnd(page, "First from the top");

        yield* wheel(page, -3000);
        yield* settled(view(page), (now) => now.scrollTop < -80 && shown(now));
        yield* sendFrom(page, "Second by the button", "button");
        yield* atTheEnd(page, "Second by the button");

        const still = yield* promise(async () => {
          const seen = sampling(page);
          await typed(page, "Third at the end", "enter");
          return seen;
        });
        expect(still.length).toBeGreaterThan(1);
        expect(still.every((top) => top === 0)).toBe(true);
        yield* atTheEnd(page, "Third at the end");

        yield* promise(() => page.emulateMedia({ reducedMotion: "reduce" }));
        yield* jumpTick(page, 1);
        yield* settled(view(page), (now) => now.scrollTop < -2000 && shown(now));
        const landing = yield* promise(async () => {
          const seen = sampling(page);
          await typed(page, "Fourth, reduced", "enter");
          return seen;
        });
        const first = landing.findIndex((top) => top === 0);
        expect(first).toBeGreaterThan(0);
        expect(Math.abs((landing[first - 1] ?? 0) - (landing[0] ?? 0))).toBeLessThan(100);
      }),
  );

  it.effect(
    "takes the view to the end when a message is sent while a run is going, keeps a wheel turn after the send, and moves a reader who does not send by nothing that arrives",
    () =>
      Effect.gen(function* () {
        const { window, page, script } = yield* railHome();
        yield* open(window, long);
        yield* resizedTo(window, 1400, 900);
        yield* settled(look(page), (now) => now.ticks === 35, "60 seconds");

        yield* sendFrom(page, "tool: sleep 300", "enter");
        yield* promise(() =>
          page.getByRole("button", { name: "Stop", exact: true }).waitFor({ timeout: 20_000 }),
        );
        yield* wheel(page, -3000);
        yield* settled(view(page), (now) => now.scrollTop < -80 && shown(now));
        const before = yield* anchor(page);
        expect(before).not.toBeNull();
        yield* script("pico/transcript/write", {
          session: long,
          entries: [
            { kind: "input", data: { from: "acme/other-device", text: "From another device" } },
            {
              kind: "model-result",
              data: {
                _tag: "Reply",
                model: { provider: "anthropic", model: "claude-haiku-4-5" },
                content: [{ type: "text", text: "A reply nobody sent for" }],
                stop: "end",
                usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
                seen: 1,
              },
            },
          ] as unknown as Schema.Json,
        });
        yield* Effect.sleep("2 seconds");
        const after = yield* anchorTop(page, before?.seqs ?? "");
        expect(Math.abs((after ?? Number.NaN) - (before?.top ?? 0))).toBeLessThan(2);
        expect((yield* view(page)).scrollTop).toBeLessThan(-80);

        yield* sendFrom(page, "Steer while it runs", "enter");
        yield* settled(
          Effect.all([view(page), rowShown(page, "Steer while it runs")]),
          ([now, row]) => now.scrollTop === 0 && hidden(now) && row,
          "20 seconds",
        );
        yield* Effect.sleep("3 seconds");
        const [now, row] = yield* Effect.all([view(page), rowShown(page, "Steer while it runs")]);
        expect(now.scrollTop).toBe(0);
        expect(row).toBe(true);
        expect(hidden(now)).toBe(true);

        yield* wheel(page, -3000);
        yield* settled(view(page), (each) => each.scrollTop < -80 && shown(each));
        const stopped = yield* promise(async () => {
          const turned = page.evaluate(
            () =>
              new Promise<number>((done) => {
                const scroller = document.querySelector('[aria-label="Conversation"]');
                const began = performance.now();
                const poll = () => {
                  if (scroller?.hasAttribute("data-gliding") === true) {
                    scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -400 }));
                    return done(scroller.scrollTop);
                  }
                  if (performance.now() - began > 10_000) return done(Number.NaN);
                  return requestAnimationFrame(poll);
                };
                poll();
              }),
          );
          await typed(page, "Then a wheel turn", "enter");
          return turned;
        });
        expect(stopped).toBeLessThan(-80);
        yield* Effect.sleep("600 millis");
        const wheeled = yield* anchor(page);
        expect((yield* view(page)).scrollTop).toBeLessThan(-80);
        yield* promise(() => page.getByRole("button", { name: "Stop", exact: true }).click());
        yield* promise(() => page.getByText("Interrupted").first().waitFor({ timeout: 20_000 }));
        yield* Effect.sleep("2 seconds");
        expect((yield* view(page)).scrollTop).toBeLessThan(-80);
        const kept = yield* anchorTop(page, wheeled?.seqs ?? "");
        expect(Math.abs((kept ?? Number.NaN) - (wheeled?.top ?? 0))).toBeLessThan(2);
      }),
  );
});
