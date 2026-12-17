import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "../../../../src/api.ts";

const color = (calls: number) => `#00000${calls}`;

export default Plugin.define(Plugin.api("acme/shifting-theme", {}), {
  requires: [UiApi],
  setup: () =>
    Effect.gen(function* () {
      const tokenCalls = yield* Ref.make(0);
      const themeCalls = yield* Ref.make(0);
      yield* Hooks.on(
        UiApi.hooks.tokens,
        (tokens) =>
          Effect.map(
            Ref.updateAndGet(tokenCalls, (calls) => calls + 1),
            (calls) => [
              ...tokens,
              {
                name: "acme/shifting-theme.accent",
                light: color(calls),
                dark: color(calls),
              },
            ],
          ),
        { stage: "extend" },
      );
      yield* Hooks.on(
        UiApi.hooks.themes,
        (themes) =>
          Effect.map(
            Ref.updateAndGet(themeCalls, (calls) => calls + 1),
            (calls) => [...themes, { dark: { colors: { card: color(calls) } } }],
          ),
        { stage: "extend" },
      );
    }),
});
