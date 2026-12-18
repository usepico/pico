import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "../../../../src/api.ts";

const call = { action: "acme/rejected-views/view", input: {} };

// Each handler appends one view that is valid but for one field, so the views hook's schema
// rejects each handler for that field alone.
const rejected: ReadonlyArray<unknown> = [
  { title: "Notes", call: { action: "notes", input: {} } },
  { title: "Panel", call, kind: "panel" },
  { title: "Labeled", call, label: "Labeled title" },
];

export default Plugin.define(Plugin.api("acme/rejected-views", {}), {
  requires: [UiApi],
  setup: () =>
    Effect.forEach(
      rejected,
      (view) =>
        Hooks.on(UiApi.hooks.views, (views) => Effect.succeed([...views, view] as typeof views), {
          stage: "extend",
        }),
      { discard: true },
    ),
});
