import * as Effect from "effect/Effect";
import { saying } from "../pico.ts";
import type { PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T7K1";

const page = `<style>
  body { display: grid; place-content: center; min-height: 100vh; font: 16px/1.5 sans-serif; color: var(--foreground); }
  main { width: 360px; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 6px 0; border-top: 1px solid var(--border); }
  svg { margin-top: 16px; }
</style>
<main>
  <h1>Harbor tides</h1>
  <p>Today at the harbor:</p>
  <table>
    <tr><td>Low tide</td><td>6:40</td></tr>
    <tr><td>High tide</td><td>13:05</td></tr>
    <tr><td>Low tide</td><td>19:12</td></tr>
  </table>
  <svg width="360" height="80" role="img" aria-label="Tide heights">
    <rect x="0" y="40" width="80" height="40" fill="var(--chart-1)" />
    <rect x="100" y="10" width="80" height="70" fill="var(--chart-2)" />
    <rect x="200" y="50" width="80" height="30" fill="var(--chart-1)" />
  </svg>
</main>`;

export const htmlUi: PluginShots = {
  plugin: "html-ui",
  prepare: (scene) =>
    Effect.gen(function* () {
      yield* scene.file("tides.html", page);
      yield* scene.chat(session, saying("Open [tides.html](tides.html)."));
    }),
  shots: [
    {
      name: "page",
      session,
      act: async (page) => {
        await page.getByRole("link", { name: "tides.html", exact: true }).click();
        await page.frameLocator('iframe[title="tides.html"]').locator("h1").waitFor();
      },
      wait: 'iframe[title="tides.html"]',
      shoot: ['iframe[title="tides.html"]'],
      space: -6,
    },
  ],
};
