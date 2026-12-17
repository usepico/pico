import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "../../../../src/api.ts";

export default Plugin.define(Plugin.api("acme/tokens", {}), {
  requires: [UiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.tokens,
      (tokens) =>
        Effect.succeed([
          ...tokens,
          { name: "acme/tokens.highlight", light: "$card", dark: "$card" },
        ]),
      { stage: "extend" },
    ),
});
