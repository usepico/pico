import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { type Fill, UiApi } from "../../../../src/api.ts";

const badge = { action: "acme/rejected-fills/badge", input: {} };

// Each handler appends one fill that is valid but for one field, so the fills hook's schema
// rejects each handler for that field alone.
const rejected: ReadonlyArray<Fill> = [
  { slot: "strip-end", key: "rejected", call: badge },
  { slot: "pico/layout/strip-end", key: "", call: badge },
  { slot: "pico/layout/strip-end", key: "rejected", call: { action: "badge", input: {} } },
];

export default Plugin.define(Plugin.api("acme/rejected-fills", {}), {
  requires: [UiApi],
  setup: () =>
    Effect.forEach(
      rejected,
      (fill) =>
        Hooks.on(UiApi.hooks.fills, (fills) => Effect.succeed([...fills, fill]), {
          stage: "extend",
        }),
      { discard: true },
    ),
});
