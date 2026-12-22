import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";

const BadUiApi = Plugin.api("acme/bad-ui", {});

const bundle = AbsolutePath.make(Bun.fileURLToPath(new URL("./ui.js", import.meta.url)));

export default Plugin.define(BadUiApi, {
  defaultEnabled: false,
  setup: () =>
    Hooks.on(
      UiApi.hooks.bundles,
      (bundles) => Effect.succeed([...bundles, { plugin: BadUiApi.name, file: bundle }]),
      { stage: "extend" },
    ),
});
