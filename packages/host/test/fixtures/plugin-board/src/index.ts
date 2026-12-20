import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";

const BoardApi = Plugin.api("acme/board", {});

export default Plugin.define(BoardApi, {
  setup: () =>
    Hooks.on(
      UiApi.hooks.bundles,
      (bundles) =>
        Effect.succeed([
          ...bundles,
          {
            plugin: BoardApi.name,
            file: AbsolutePath.make(Bun.fileURLToPath(new URL("./ui.js", import.meta.url))),
          },
        ]),
      { stage: "extend" },
    ),
});
