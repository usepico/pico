import { asking } from "../pico.ts";
import type { PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T4S1";

export const ask: PluginShots = {
  plugin: "ask",
  prepare: (scene) =>
    scene.chat(
      session,
      asking([
        {
          question: "Which database should the billing service use?",
          options: [
            { label: "Postgres", detail: "The other services already run on it." },
            { label: "SQLite", detail: "Nothing to run, but one writer at a time." },
          ],
        },
      ]),
    ),
  shots: [
    {
      name: "card",
      session,
      wait: "[data-ask-card]",
      shoot: ["[data-ask-card]"],
    },
  ],
};
