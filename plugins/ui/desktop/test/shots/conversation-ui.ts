import * as Effect from "effect/Effect";
import { inSession, runEntries, type PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T7A1";
const row = (type: string) =>
  inSession(
    session,
    `[data-testid="conversation-ui/row"][data-type="pico/conversation-ui/${type}"]`,
  );

const reply = `${row("assistant")} [data-testid="markdown-ui/markdown"]`;

export const conversationUi: PluginShots = {
  plugin: "conversation-ui",
  prepare: (scene) =>
    Effect.gen(function* () {
      yield* scene.create(session);
      yield* scene.call("pico/transcript/write", {
        session,
        entries: runEntries({
          id: "01KDVDNAZ9GMVY4WD7SY5WW0A1",
          user: "Which tests cover the invoice service?",
          tool: {
            name: "bash",
            input: { command: "grep -rl invoice test" },
            result: "test/invoice.test.ts\ntest/refund.test.ts",
          },
          text: "Two files cover it:\n\n- `test/invoice.test.ts` checks totals and rounding.\n- `test/refund.test.ts` checks the refund path.",
        }),
      });
    }),
  shots: [
    {
      name: "conversation",
      session,
      wait: row("assistant"),
      // The footer under the last reply shows the time it was written, so the picture ends above it, and leaves
      // the message field out with it.
      shoot: [row("user"), row("steps"), reply],
    },
  ],
};
