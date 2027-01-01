import * as Effect from "effect/Effect";
import { inSession, runEntries, type PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T7M1";
const steps = inSession(
  session,
  '[data-testid="conversation-ui/row"][data-type="pico/conversation-ui/steps"]',
);
const diff = inSession(session, '[role="region"][aria-label="Diff of src/refund.ts"]');
const tag = "B67E";
const patch = `[src/refund.ts#${tag}]\nPUT 5.=5:\n+export const refund = (cents: number) => -cents;\n`;
const changed = [
  " 3|export const invoice = (cents: number) => cents;",
  " 4|",
  "-5|export const refund = (cents: number) => cents;",
  "+5|export const refund = (cents: number) => -cents;",
].join("\n");

export const editUi: PluginShots = {
  plugin: "edit-ui",
  prepare: (scene) =>
    Effect.gen(function* () {
      yield* scene.create(session);
      yield* scene.call("pico/transcript/write", {
        session,
        entries: runEntries({
          id: "01KDVDNAZ9GMVY4WD7SY5WW0E1",
          user: "Make refunds negative.",
          tool: {
            name: "edit",
            input: { input: patch },
            result: "Edited src/refund.ts",
            answer: {
              action: "pico/files-tools/edit",
              output: { path: "src/refund.ts", tag: "C3A9", diff: changed },
            },
          },
          text: "Refunds are negative now.",
        }),
      });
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
      shoot: [steps],
    },
  ],
};
