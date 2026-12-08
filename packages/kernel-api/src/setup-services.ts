import type { Hooks } from "./hooks.ts";
import type { Lifecycle } from "./lifecycle.ts";
import type { PluginData } from "./plugin-data.ts";

export type SetupServices = PluginData | Hooks | Lifecycle;
