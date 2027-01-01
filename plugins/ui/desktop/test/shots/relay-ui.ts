import * as Effect from "effect/Effect";
import type { PluginShots } from "./define.ts";
import { openTab } from "./open.ts";

export const relayUi: PluginShots = {
  plugin: "relay-ui",
  home: "own",
  size: { width: 900, height: 420 },
  prepare: () => Effect.void,
  shots: [
    {
      name: "phones",
      act: (page) => openTab(page, "Phones"),
      wait: 'p:has-text("Then restart pico")',
      shoot: ["body"],
    },
  ],
};
