import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { PluginData, type PluginId } from "@pico/plugin-api";

export const pluginData = (data: string, plugin: PluginId) =>
  Effect.gen(function* () {
    const dir = `${data}/${plugin.slice(plugin.indexOf("/") + 1)}`;
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(dir, { recursive: true });
    return Context.make(PluginData, PluginData.of({ dir }));
  });
