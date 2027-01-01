import * as Effect from "effect/Effect";
import type { PluginShots } from "./define.ts";
import { openTab } from "./open.ts";

export const themeUi: PluginShots = {
  plugin: "theme-ui",
  home: "own",
  size: { width: 900, height: 600 },
  prepare: () => Effect.void,
  shots: [
    {
      name: "theme",
      act: async (page) => {
        await openTab(page, "Settings");
        await page.getByPlaceholder("Find a setting").fill("theme");
        await page
          .locator('[data-field="pico/theme-ui/theme"]')
          .first()
          .selectOption({ label: "Dracula" });
        await page.locator('[data-field="bar:main"]').click();
        await page.getByText("Saved.").waitFor();
        await page.getByText("Saved.").waitFor({ state: "hidden", timeout: 15_000 });
      },
      wait: "[data-settings-ui]",
      withoutScrollbars: true,
      shoot: ["body"],
    },
  ],
};
