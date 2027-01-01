import * as Effect from "effect/Effect";
import { inSession, type PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T7G1";
const field = inSession(session, "[data-message-field]");
const popup = '[role="listbox"][aria-label="Suggestions"]';

export const mentionsUi: PluginShots = {
  plugin: "mentions-ui",
  prepare: (scene) =>
    Effect.gen(function* () {
      yield* scene.file("quay.ts", "export const invoice = 1;\n");
      yield* scene.file("quay.test.ts", "export const test = 1;\n");
      yield* scene.file(
        ".agents/skills/quay-review/SKILL.md",
        "---\nname: quay-review\ndescription: Review a quay change.\n---\n\nRead the quay rules first.\n",
      );
      yield* scene.chat(session, "Which tests cover the invoice service?");
    }),
  shots: [
    {
      name: "groups",
      session,
      act: async (page) => {
        await page.locator(field).click();
        await page.keyboard.type("Check @quay");
      },
      wait: `${popup} mark:text-is("quay")`,
      shoot: [popup, inSession(session, "form:has([data-message-field])")],
    },
  ],
};
