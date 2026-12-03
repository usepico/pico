import type { Hooks } from "./hooks.ts";
import type { Keys } from "./keys.ts";
import type { Lifecycle } from "./lifecycle.ts";
import type { PluginData } from "./plugin-data.ts";
import type { Providers } from "./providers.ts";
import type { Transcript } from "./transcript.ts";

export type SetupServices = PluginData | Hooks | Providers | Transcript | Keys | Lifecycle;
