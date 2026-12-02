import type { Actions } from "./actions.ts";
import type { Hooks } from "./hooks.ts";
import type { Keys } from "./keys.ts";
import type { PluginData } from "./plugin-data.ts";
import type { Sessions } from "./sessions.ts";
import type { Transcript } from "./transcript.ts";

export type HandlerServices = Sessions | Transcript | Actions | Keys | PluginData | Hooks;
