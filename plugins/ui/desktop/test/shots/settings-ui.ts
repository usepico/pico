import * as Effect from "effect/Effect";
import type { PluginShots } from "./define.ts";
import { openTab } from "./open.ts";

export const settingsUi: PluginShots = {
  plugin: "settings-ui",
  home: "own",
  size: { width: 900, height: 520 },
  prepare: () => Effect.void,
  shots: [
    {
      name: "settings",
      act: async (page) => {
        await openTab(page, "Settings");
        await page.getByPlaceholder("Find a setting").fill("days to keep");
        await page.locator('[data-field="pico/retention/executionsDays"]').fill("30");
      },
      wait: '[data-bar] [role="status"]',
      withoutScrollbars: true,
      shoot: ["body"],
    },
  ],
};
