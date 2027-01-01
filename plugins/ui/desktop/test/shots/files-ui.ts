import * as Effect from "effect/Effect";
import { saying } from "../pico.ts";
import type { PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T8F1";

export const filesUi: PluginShots = {
  plugin: "files-ui",
  prepare: (scene) =>
    Effect.gen(function* () {
      yield* scene.file(
        "src/accounts/invoices/archive/2030/q1/billing.ts",
        [
          'import { round } from "./money";',
          "",
          "export interface Line {",
          "  readonly description: string;",
          "  readonly cents: number;",
          "}",
          "",
          "export const total = (lines: readonly Line[]) =>",
          "  lines.reduce((sum, line) => sum + line.cents, 0);",
          "",
          "export const invoice = (lines: readonly Line[]) => {",
          "  const net = total(lines);",
          "  const tax = round(net / 5);",
          "  return { net, tax, gross: net + tax };",
          "};",
          "",
        ].join("\n"),
      );
      yield* scene.chat(
        session,
        saying(
          "Look at [billing.ts](~/files-ui/demo/src/accounts/invoices/archive/2030/q1/billing.ts:12).",
        ),
      );
    }),
  shots: [
    {
      name: "page",
      session,
      act: async (page) => {
        await page.getByRole("link", { name: "billing.ts" }).click();
      },
      wait: 'pre:has-text("gross")',
      shoot: ['nav[aria-label="Path"]', 'pre[aria-hidden="true"]'],
    },
  ],
};
