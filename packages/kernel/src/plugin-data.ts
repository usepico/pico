import * as Context from "effect/Context";
import { PluginData } from "@pico/kernel-api";

export const pluginData = (dir: string): Context.Context<PluginData> =>
  Context.make(PluginData, PluginData.of({ dir }));
