import { saying } from "../pico.ts";
import { inSession, type PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T7D1";
const reply = [
  "A refund goes through three steps:",
  "",
  "```mermaid",
  "flowchart LR",
  "  Request --> Lookup --> Reverse --> Receipt",
  "```",
].join("\n");

export const mermaidUi: PluginShots = {
  plugin: "mermaid-ui",
  prepare: (scene) => scene.chat(session, saying(reply)),
  shots: [
    {
      name: "diagram",
      session,
      wait: inSession(session, '[aria-label="Diagram"] svg'),
      shoot: [inSession(session, '[data-testid="markdown-ui/markdown"]')],
    },
  ],
};
