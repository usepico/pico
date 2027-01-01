import * as Effect from "effect/Effect";
import { inSession, runEntries, type PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T7H1";
const rail = inSession(session, '[data-testid="message-rail-ui/rail"]');
const lastTick = `${rail} button[aria-label^="Message 3: "]`;
const row = (type: string) =>
  inSession(
    session,
    `[data-testid="conversation-ui/row"][data-type="pico/conversation-ui/${type}"]`,
  );

export const messageRailUi: PluginShots = {
  plugin: "message-rail-ui",
  prepare: (scene) =>
    Effect.gen(function* () {
      yield* scene.create(session);
      yield* scene.call("pico/transcript/write", {
        session,
        entries: [
          ...runEntries({
            id: "01KDVDNAZ9GMVY4WD7SY5WW0R1",
            user: "Which tests cover the invoice service?",
            text: "Two files: `invoice.test.ts` and `refund.test.ts`.",
            open: true,
          }),
          ...runEntries({
            id: "01KDVDNAZ9GMVY4WD7SY5WW0R2",
            user: "Add one for a refund larger than the invoice.",
            text: "Added it to `refund.test.ts`.",
            open: true,
          }),
          ...runEntries({
            id: "01KDVDNAZ9GMVY4WD7SY5WW0R3",
            user: "Run the invoice tests again.",
            text: "All 14 tests pass:\n\n- `invoice.test.ts`: 9\n- `refund.test.ts`: 5",
            open: true,
          }),
        ],
      });
    }),
  shots: [
    {
      name: "rail",
      session,
      wait: rail,
      space: 4,
      // The conversation's scrollbar stands right of the ticks and is not part of the picture.
      limit: { width: 558 },
      shoot: [row("user"), `${row("assistant")}:has(ul)`, lastTick],
    },
  ],
};
