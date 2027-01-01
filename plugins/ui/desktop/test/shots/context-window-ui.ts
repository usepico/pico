import { filling } from "../pico.ts";
import { inSession, type PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T7E1";

export const contextWindowUi: PluginShots = {
  plugin: "context-window-ui",
  prepare: (scene) => scene.chat(session, filling({ input: 620_000 })),
  shots: [
    {
      name: "meter",
      session,
      wait: inSession(session, '[data-testid="context-window-ui/meter"]'),
      shoot: [inSession(session, "form:has([data-message-field])")],
    },
  ],
};
