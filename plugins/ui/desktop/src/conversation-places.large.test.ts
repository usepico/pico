import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import { FirstParty } from "../test/pico.ts";
import {
  reload,
  scrollToSeq,
  scrollUp,
  setup,
  shownAt,
  turns,
} from "../test/conversation-places-window.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a conversation in the desktop window", (it) => {
  it.effect(
    "comes back where its reader left it after a reload, 900 px up and in the middle",
    () =>
      Effect.gen(function* () {
        const { window } = yield* setup;
        for (const place of [
          () => scrollUp(window, 900),
          () => scrollToSeq(window, turns * 2),
        ]) {
          const left = yield* place();
          expect(left.scrollTop).toBeLessThan(-500);
          yield* Effect.sleep("600 millis");
          for (let round = 0; round < 5; round++) {
            yield* reload(window);
            yield* shownAt(window, left);
          }
        }
      }).pipe(Effect.scoped),
    400_000,
  );
});
