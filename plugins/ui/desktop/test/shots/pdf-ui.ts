import * as Effect from "effect/Effect";
import { line, pdfWith } from "../pdf-ui-samples.ts";
import { saying } from "../pico.ts";
import type { PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T9P1";

const where = "docs/harbor/reports/2030/spring/harbor-report.pdf";

const bar = (x: number, height: number, color: string) => `${color} rg ${x} 70 60 ${height} re f\n`;

const report = pdfWith([
  {
    box: "0 0 800 460",
    draws:
      line("Harbor report", 60, 385, 34) +
      line(
        "The gate opened 41 times this spring, and the boats waited less each month.",
        60,
        345,
        16,
      ) +
      line("Minutes a boat waited at the gate", 60, 290, 16) +
      bar(70, 180, "0.25 0.35 0.8") +
      bar(170, 130, "0.25 0.35 0.8") +
      bar(270, 80, "0.9 0.6 0.2") +
      "0 g\n" +
      line("March", 76, 48, 14) +
      line("April", 180, 48, 14) +
      line("May", 284, 48, 14),
  },
  { box: "0 0 800 460", draws: line("The boats of the spring", 60, 385, 34) },
]);

export const pdfUi: PluginShots = {
  plugin: "pdf-ui",
  prepare: (scene) =>
    Effect.gen(function* () {
      yield* scene.bytes(where, report);
      yield* scene.chat(session, saying(`Open [harbor-report.pdf](${where}).`));
    }),
  shots: [
    {
      name: "page",
      session,
      act: async (page) => {
        await page.getByRole("link", { name: "harbor-report.pdf", exact: true }).click();
      },
      wait: '[data-testid="pdf-ui/page"][aria-label="Page 1 of 2"] canvas',
      shoot: ['nav[aria-label="Path"]', '[data-testid="pdf-ui/pages"]'],
      withoutScrollbars: true,
      limit: { height: 500 },
    },
  ],
};
