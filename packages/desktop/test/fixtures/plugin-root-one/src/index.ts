import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { ServerApi } from "@usepico/server/api";

// Adds a UI root of its own, so a home with another such plugin has two.
export default Plugin.define(Plugin.api("acme/root-one", {}), {
  requires: [ServerApi],
  setup: () =>
    Hooks.on(
      ServerApi.hooks.roots,
      (roots) => Effect.succeed([...roots, { action: "acme/root-one/root", input: {} }]),
      { stage: "extend" },
    ),
});
