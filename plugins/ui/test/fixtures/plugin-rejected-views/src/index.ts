import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "../../../../src/api.ts";

// Its view's call names no plugin's action, so the views hook's schema rejects it.
export default Plugin.define(Plugin.api("acme/rejected-views", {}), {
  requires: [UiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.views,
      (views) =>
        Effect.succeed([...views, { title: "Notes", call: { action: "notes", input: {} } }]),
      { stage: "extend" },
    ),
});
