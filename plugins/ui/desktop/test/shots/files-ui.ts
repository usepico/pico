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
        Array.from({ length: 16 }, (_, n) => `export const line${n + 1} = ${n + 1};`).join("\n") +
          "\n",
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
      wait: "[data-lines]",
      shoot: ['nav[aria-label="Path"]', "div:has(> [data-lines])"],
    },
  ],
};
