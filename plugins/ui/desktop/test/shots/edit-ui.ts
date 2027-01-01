import * as Effect from "effect/Effect";
import { editing } from "../pico.ts";
import { inSession, type PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T7M1";
const diff = inSession(session, '[role="region"][aria-label^="Diff of "]');
const file = `export const currency = "USD";

export const invoice = (cents: number) => cents;

export const refund = (cents: number) => cents;
`;
const tag = "B67E";

export const editUi: PluginShots = {
  plugin: "edit-ui",
  prepare: (scene) =>
    Effect.gen(function* () {
      yield* scene.file("refund.ts", file);
      yield* scene.chat(
        session,
        editing(
          `[refund.ts#${tag}]\nPUT 5.=5:\n+export const refund = (cents: number) => -cents;\n`,
        ),
      );
    }),
  shots: [
    {
      name: "edit",
      session,
      act: async (page) => {
        await page.getByRole("button", { name: /^Worked for / }).click();
        await page.getByRole("button", { name: "edit", exact: true }).click();
      },
      wait: diff,
      shoot: [diff],
      space: 0,
    },
  ],
};
