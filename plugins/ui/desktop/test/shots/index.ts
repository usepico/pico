import { ask } from "./ask.ts";
import { composerUi } from "./composer-ui.ts";
import type { PluginShots } from "./define.ts";

export const known: ReadonlyArray<PluginShots> = [ask, composerUi];
