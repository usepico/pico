import * as Effect from "effect/Effect";
import { asking } from "../pico.ts";
import type { PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T4S2";
const panel = '[data-testid="ask/reopen"]';
const field = "[data-message-field]";
const popup = '[role="listbox"][aria-label="Suggestions"]';

export const composerUi: PluginShots = {
  plugin: "composer-ui",
  home: "own",
  prepare: (scene) =>
    Effect.gen(function* () {
      yield* scene.file("billing.ts", "export const invoice = 1;\n");
      yield* scene.file("billing.test.ts", "export const test = 1;\n");
      yield* scene.chat(
        session,
        asking([
          {
            question: "Which database should the billing service use?",
            options: [{ label: "Postgres" }],
          },
        ]),
      );
    }),
  shots: [
    {
      name: "parts",
      session,
      act: async (page) => {
        await page.getByRole("button", { name: "Close the questions" }).click();
        await page.locator(field).click();
        await page.keyboard.type("Compare it with the old invoices in @billing.t");
      },
      wait: `${popup} mark:text-is("billing.t")`,
      shoot: [panel, popup, "form:has([data-message-field])"],
      marks: [
        { on: panel, label: "1" },
        { on: popup, label: "2" },
        { on: field, label: "3" },
        { on: '[data-testid="composer-ui/row"]', label: "4" },
      ],
    },
  ],
};
