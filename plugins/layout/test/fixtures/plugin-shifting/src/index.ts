import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";

// Each run of the views or themes hook adds a value that counts the runs so far.
export default Plugin.define(Plugin.api("acme/shifting", {}), {
  requires: [UiApi],
  setup: () =>
    Effect.gen(function* () {
      const viewCalls = yield* Ref.make(0);
      const themeCalls = yield* Ref.make(0);
      yield* Hooks.on(
        UiApi.hooks.views,
        (views) =>
          Effect.map(
            Ref.updateAndGet(viewCalls, (calls) => calls + 1),
            (calls) => [
              ...views,
              { title: `View ${calls}`, call: { action: "acme/shifting/view", input: {} } },
            ],
          ),
        { stage: "extend" },
      );
      yield* Hooks.on(
        UiApi.hooks.themes,
        (themes) =>
          Effect.map(
            Ref.updateAndGet(themeCalls, (calls) => calls + 1),
            (calls) => [...themes, { dark: { colors: { card: `#00000${calls}` } } }],
          ),
        { stage: "extend" },
      );
    }),
});
