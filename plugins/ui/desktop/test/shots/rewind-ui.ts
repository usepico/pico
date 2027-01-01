import * as Effect from "effect/Effect";
import { runEntries, type PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T4S3";
const bar = '[data-testid="rewind-ui/editing"]';
const form = "form:has([data-message-field])";

export const rewindUi: PluginShots = {
  plugin: "rewind-ui",
  prepare: (scene) =>
    Effect.gen(function* () {
      yield* scene.create(session);
      yield* scene.call("pico/transcript/write", {
        session,
        entries: [
          ...runEntries({
            id: "01KDVDNAZ9GMVY4WD7SY5WW0E1",
            user: "say: Done. All 14 tests pass.",
            text: "Done. All 14 tests pass.",
            open: true,
          }),
          ...runEntries({
            id: "01KDVDNAZ9GMVY4WD7SY5WW0E2",
            user: "Add a nightly backup",
            text: "Added a nightly backup job.",
            open: true,
          }),
        ],
      });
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
