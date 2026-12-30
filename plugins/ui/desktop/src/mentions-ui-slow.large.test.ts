import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import { promise, settled } from "../test/layout-window.ts";
import { opened, recorded, recordList, slowPico } from "../test/mentions-window.ts";
import { FirstParty } from "../test/pico.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the list of @ over a connection with 150 ms for each call", (it) => {
  it.effect(
    "shows no loading line for each letter of @harbor-r, and says at most once that the first rows load",
    () =>
      Effect.gen(function* () {
        const { window, field } = yield* opened();
        const { page } = window;
        yield* slowPico(window, 75);
        yield* promise(() => field.click());
        yield* recordList(window);
        for (const letter of "@harbor-r") {
          yield* promise(() => page.keyboard.type(letter));
          yield* promise(() => page.waitForTimeout(100));
        }
        const timeline = yield* settled(
          recorded(window),
          (all) => all.at(-1)?.[1] === "live: harbor-review",
        );
        const live = timeline.findIndex(([, shown]) => shown.startsWith("live"));
        expect(live).toBeGreaterThan(-1);
        // Typed 100 ms apart, no letter has an answer before the next one replaces its range, so the list stays
        // out of sight until the typing stops, and then it does not say it loads again.
        expect(
          timeline.slice(0, live).filter(([, shown]) => shown.startsWith("loading")).length,
        ).toBeLessThanOrEqual(1);
        expect(timeline.slice(live).some(([, shown]) => shown.startsWith("loading"))).toBe(false);
      }).pipe(Effect.scoped),
    300_000,
  );
});
