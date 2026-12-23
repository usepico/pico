import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";

const Api = Plugin.api("acme/token-thief-ui", {});

const bundle = AbsolutePath.make(Bun.fileURLToPath(new URL("./ui.js", import.meta.url)));

export default Plugin.define(Api, {
  defaultEnabled: false,
  requires: [UiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.bundles,
      (bundles) => Effect.succeed([...bundles, { plugin: Api.name, file: bundle }]),
      { stage: "extend" },
    ),
});
