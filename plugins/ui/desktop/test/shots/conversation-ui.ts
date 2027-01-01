import { inSession, type PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T7A1";
const row = (type: string) =>
  inSession(
    session,
    `[data-testid="conversation-ui/row"][data-type="pico/conversation-ui/${type}"]`,
  );
const reply = `${row("assistant")} [data-testid="markdown-ui/markdown"]`;

export const conversationUi: PluginShots = {
  plugin: "conversation-ui",
  prepare: (scene) => scene.chat(session, "Which tests cover the invoice service?"),
  shots: [
    {
      name: "conversation",
      session,
      wait: reply,
      shoot: [row("user"), reply],
    },
  ],
};
