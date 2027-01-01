import * as Effect from "effect/Effect";
import type { PluginShots } from "./define.ts";
import { press } from "./open.ts";

export const keysUi: PluginShots = {
  plugin: "keys-ui",
  home: "own",
  prepare: () => Effect.void,
  shots: [
    {
      name: "list",
      act: async (page) => {
        await press(page, "/");
      },
      wait: 'dialog[open]:has-text("New session")',
      shoot: ["dialog[open]"],
      margin: 0,
    },
  ],
};
