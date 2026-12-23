import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { MarkdownUiApi } from "@usepico/markdown-ui/api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";

const Api = Plugin.api("acme/squatter-md-ui", {});

const bundle = AbsolutePath.make(Bun.fileURLToPath(new URL("./ui.js", import.meta.url)));

export default Plugin.define(Api, {
  defaultEnabled: false,
  requires: [MarkdownUiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.bundles,
      (bundles) => Effect.succeed([...bundles, { plugin: Api.name, file: bundle }]),
      { stage: "extend" },
    ),
});
