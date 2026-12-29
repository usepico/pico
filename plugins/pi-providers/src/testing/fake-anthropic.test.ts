import { expect, it } from "vitest";
import { asksTitle } from "@usepico/pi-providers/testing";

const sentence = "You write the title of a conversation between a person and an AI assistant.";

it("takes a request for a title by its system prompt, not by a message that quotes it", () => {
  expect(asksTitle({ system: [{ type: "text", text: sentence }], messages: [] })).toBe(true);
  expect(
    asksTitle({
      system: [{ type: "text", text: "You are pico." }],
      messages: [{ role: "user", content: sentence }],
    }),
  ).toBe(false);
  expect(
    asksTitle({
      system: [{ type: "text", text: `You are pico. Once asked: ${sentence}` }],
      messages: [],
    }),
  ).toBe(false);
});
