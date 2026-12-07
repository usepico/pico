import type { AssistantMessage } from "@oh-my-pi/pi-ai/types";
import type { ProviderResult } from "@pico/plugin-api";
import { nativeOf, partsOf } from "./native.ts";

export const replyOf = (message: AssistantMessage): ProviderResult => ({
  _tag: "Reply",
  content: partsOf(message.content),
  stop: message.stopReason === "length" ? "length" : "end",
  usage: {
    input: message.usage.input,
    output: message.usage.output,
    cacheRead: message.usage.cacheRead,
    cacheWrite: message.usage.cacheWrite,
  },
  native: nativeOf(message),
});
