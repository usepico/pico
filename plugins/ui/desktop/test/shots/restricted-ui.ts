import * as Effect from "effect/Effect";
import type { PluginShots } from "./define.ts";

export const restrictedUi: PluginShots = {
  plugin: "restricted-ui",
  home: "own",
  restricted: [
    {
      restricted: false,
      at: "2027-01-01T00:00:00.000Z",
      ended: "exited with code 79 before it was ready",
      code: 79,
      problems: ['tool "count_things" is in both pico/automation-tools and me/clash'],
    },
  ],
  size: { width: 900, height: 420 },
  prepare: () => Effect.void,
  shots: [
    {
      name: "card",
      wait: '[data-testid="restricted-ui/card"]',
      shoot: ['[data-testid="restricted-ui/button"]', '[data-testid="restricted-ui/card"]'],
    },
  ],
};
