import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { Message, Seq } from "@pico/plugin-api";

describe("Message", () => {
  it("encodes image bytes as base64, so messages travel as JSON action input", () => {
    const message: Message = {
      role: "user",
      seq: Seq.make(1007),
      parts: [
        { type: "image", mime: "image/png", data: new Uint8Array([137, 80, 78, 71]) },
        { type: "text", text: "Here is its admin page." },
      ],
    };
    const json = {
      role: "user",
      seq: 1007,
      parts: [
        { type: "image", mime: "image/png", data: "iVBORw==" },
        { type: "text", text: "Here is its admin page." },
      ],
    };
    expect(Schema.encodeSync(Message)(message)).toStrictEqual(json);
    expect(Schema.decodeUnknownSync(Message)(json)).toStrictEqual(message);
  });
});
