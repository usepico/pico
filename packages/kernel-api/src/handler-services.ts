import type { Actions } from "./actions.ts";
import type { Hooks } from "./hooks.ts";
import type { Kernel } from "./kernel.ts";
import type { PluginData } from "./plugin-data.ts";

export type HandlerServices = PluginData | Hooks | Actions | Kernel;
