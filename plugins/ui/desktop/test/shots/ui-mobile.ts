import * as Effect from "effect/Effect";
import { runEntries, type PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T8M1";

export const uiMobile: PluginShots = {
  plugin: "ui/mobile",
  home: "own",
  phone: true,
  prepare: (scene) =>
    Effect.gen(function* () {
      const harbor = yield* scene.workspace("harbor");
      yield* harbor.create(session);
      yield* scene.call("pico/titles/set", { session, title: "Tide tables" });
      yield* scene.call("pico/transcript/write", {
        session,
        entries: runEntries({
          id: "01KDVDNAZ9GMVY4WD7SY5WW0M1",
          user: "Which tests cover the tide tables?",
          tool: {
            name: "bash",
            input: { command: "grep -rl tides test" },
            result: "test/tides.test.ts\ntest/moon.test.ts",
          },
          text: "Two files cover it:\n\n- `test/tides.test.ts` checks the high and low times.\n- `test/moon.test.ts` checks the spring tides.",
          open: true,
        }),
      });
    }),
  shots: [
    {
      name: "page",
      act: async (page) => {
        await page.getByRole("button", { name: "Back", exact: true }).click();
        await page
          .locator(`[data-testid="workspaces-ui/session-opener"][data-session="${session}"]`)
          .click();
        // The time under a reply is when pico stored it, which differs in every run. The copy button stays.
        await page.addStyleTag({
          content: '[data-testid="conversation-ui/footer-time"] { visibility: hidden }',
        });
      },
      wait: 'text="Two files cover it:"',
      shoot: ["body"],
      margin: 0,
    },
  ],
};
