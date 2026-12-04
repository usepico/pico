import type { PluginId } from "@pico/plugin-api";

export const nameOf = (id: PluginId) => id.slice(id.indexOf("/") + 1);
