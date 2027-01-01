import * as Effect from "effect/Effect";
import type { PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T4S3";
const bar = '[data-testid="rewind-ui/editing"]';
const form = "form:has([data-message-field])";

export const rewindUi: PluginShots = {
  plugin: "rewind-ui",
  prepare: (scene) =>
    Effect.gen(function* () {
      yield* scene.chat(session, "say: Done. All 14 tests pass.");
      yield* scene.chat(session, "Add a nightly backup");
    }),
  shots: [
    {
      name: "editing",
      session,
      act: async (page) => {
        const message = page.locator('[data-type="pico/conversation-ui/user"]').last();
        await message.hover();
        await message.getByTestId("rewind-ui/edit").click();
      },
      wait: bar,
      shoot: ["[data-dimmed]", bar, form],
      marks: [
        { on: bar, label: "1" },
        { on: "[data-message-field]", label: "2" },
      ],
    },
  ],
};
