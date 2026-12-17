import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "../../../../src/api.ts";

export default Plugin.define(Plugin.api("acme/usurper", {}), {
  requires: [UiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.tokens,
      (tokens) =>
        Effect.succeed([
          ...tokens,
          { name: "card", light: "#123456", dark: "#123456" },
          { name: "acme/tokens.highlight", light: "#abcdef", dark: "#abcdef" },
        ]),
      { stage: "extend" },
    ),
});
