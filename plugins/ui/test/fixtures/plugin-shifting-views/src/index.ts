import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "../../../../src/api.ts";

export default Plugin.define(Plugin.api("acme/shifting-views", {}), {
  requires: [UiApi],
  setup: () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0);
      yield* Hooks.on(
        UiApi.hooks.views,
        (views) =>
          Effect.map(
            Ref.updateAndGet(calls, (count) => count + 1),
            (count) => [
              ...views,
              { title: `View ${count}`, call: { action: "acme/shifting-views/view", input: {} } },
            ],
          ),
        { stage: "extend" },
      );
    }),
});
