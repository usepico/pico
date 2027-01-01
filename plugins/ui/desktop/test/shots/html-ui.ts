import * as Effect from "effect/Effect";
import { saying } from "../pico.ts";
import type { PluginShots } from "./define.ts";

const name = 'h2[title="tides.html"]';
const shownBy = '[role="radiogroup"][aria-label="Shown by"]';
const session = "01KDVDNA006WS0A7AS7VS1T7K1";

const page = `<style>
  body { margin: 0; padding: 24px; font: 16px/1.5 sans-serif; color: var(--foreground); }
  table { width: 100%; max-width: 520px; border-collapse: collapse; }
  td { padding: 6px 0; border-top: 1px solid var(--border); }
  svg { display: block; width: 100%; height: 120px; margin-top: 24px; }
</style>
<h1>Harbor tides</h1>
<p>Today at the harbor:</p>
<table>
  <tr><td>Low tide</td><td>6:40</td></tr>
  <tr><td>High tide</td><td>13:05</td></tr>
  <tr><td>Low tide</td><td>19:12</td></tr>
</table>
<svg viewBox="0 0 300 100" preserveAspectRatio="none" role="img" aria-label="Tide heights">
  <rect x="10" y="50" width="70" height="50" fill="var(--chart-1)" />
  <rect x="115" y="10" width="70" height="90" fill="var(--chart-2)" />
  <rect x="220" y="60" width="70" height="40" fill="var(--chart-1)" />
</svg>`;

const where = "src/billing/payments/tides/tides.html";

export const htmlUi: PluginShots = {
  plugin: "html-ui",
  prepare: (scene) =>
    Effect.gen(function* () {
      yield* scene.file(where, page);
      yield* scene.chat(session, saying(`Open [tides.html](${where}).`));
    }),
  shots: [
    {
      name: "page",
      session,
      act: async (page) => {
        await page.getByRole("link", { name: "tides.html", exact: true }).click();
        await page
          .frameLocator('iframe[title="tides.html"]')
          .getByRole("heading", { name: "Harbor tides" })
          .waitFor();
      },
      wait: 'iframe[title="tides.html"]',
      shoot: [name, shownBy, 'iframe[title="tides.html"]'],
      margin: 8,
      // The frame is as tall as the file page, and the page is shorter.
      limit: { height: 480 },
    },
  ],
};
