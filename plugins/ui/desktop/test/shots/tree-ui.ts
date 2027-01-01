import { saying } from "../pico.ts";
import { inSession, type PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T7C1";
const reply = [
  "The invoice service is laid out like this:",
  "",
  "```tree",
  "invoice",
  "├── src",
  "│   ├── lib",
  "│   │   └── money.ts",
  "│   ├── invoice.ts",
  "│   └── refund.ts",
  "├── test",
  "│   └── refund.test.ts",
  "└── README.md",
  "```",
].join("\n");

export const treeUi: PluginShots = {
  plugin: "tree-ui",
  prepare: (scene) => scene.chat(session, saying(reply)),
  shots: [
    {
      name: "tree",
      session,
      wait: inSession(session, '[aria-label="Tree"]'),
      shoot: [inSession(session, '[data-testid="markdown-ui/markdown"]')],
    },
  ],
};
