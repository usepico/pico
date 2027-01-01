import * as Effect from "effect/Effect";
import { saying } from "../pico.ts";
import { inSession, type PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T7B1";
const reply = [
  "## Refund changes",
  "",
  "The refund path now has **three** steps:",
  "",
  "1. Look up the invoice.",
  "2. Reverse the charge.",
  "3. Send the receipt.",
  "",
  "| Step | File |",
  "| --- | --- |",
  "| Reverse | `refund.ts` |",
  "| Receipt | `receipt.ts` |",
  "",
  "```ts",
  "export const refund = (id: string) => reverse(lookup(id));",
  "```",
].join("\n");

export const markdownUi: PluginShots = {
  plugin: "markdown-ui",
  prepare: (scene) => Effect.asVoid(scene.chat(session, saying(reply))),
  shots: [
    {
      name: "reply",
      session,
      wait: `${inSession(session, '[data-testid="markdown-ui/markdown"]')} >> text="receipt.ts"`,
      shoot: [inSession(session, '[data-testid="markdown-ui/markdown"]')],
    },
  ],
};
