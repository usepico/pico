import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "../../../../src/api.ts";

export default Plugin.define(Plugin.api("acme/shifting-fills", {}), {
  requires: [UiApi],
  setup: () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0);
      yield* Hooks.on(
        UiApi.hooks.fills,
        (fills) =>
          Effect.map(
            Ref.updateAndGet(calls, (count) => count + 1),
            (count) => [
              ...fills,
              {
                slot: "pico/layout/strip-end",
                key: `fill-${count}`,
                call: { action: "acme/shifting-fills/badge", input: {} },
              },
            ],
          ),
        { stage: "extend" },
      );
    }),
});
