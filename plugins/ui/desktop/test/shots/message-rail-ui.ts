import * as Effect from "effect/Effect";
import { inSession, type PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T7H1";
const rail = inSession(session, '[data-testid="message-rail-ui/rail"]');

export const messageRailUi: PluginShots = {
  plugin: "message-rail-ui",
  prepare: (scene) =>
    Effect.gen(function* () {
      yield* scene.chat(session, "Which tests cover the invoice service?");
      yield* scene.chat(session, "Add one for the refund path.");
      yield* scene.chat(session, "Run the invoice tests again.");
    }),
  shots: [
    {
      name: "rail",
      session,
      wait: rail,
      hover: rail,
      space: 0,
      shoot: [inSession(session, '[data-testid="message-rail-ui/list"]')],
    },
  ],
};
