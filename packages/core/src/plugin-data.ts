import * as Context from "effect/Context";
import { PluginData } from "@pico/plugin-api";

export const pluginData = Context.make(
  PluginData,
  PluginData.of({
    get dir(): string {
      throw new Error("PluginData.dir arrives with the PR where the host chooses the data root");
    },
  }),
);
