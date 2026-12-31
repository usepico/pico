import { describe, expect, it } from "@effect/vitest";
import { ConversationUi } from "@usepico/conversation-ui/api";
import messageRailUi from "@usepico/message-rail-ui/ui";

const handler = messageRailUi.hooks.find(({ hook }) => hook === ConversationUi.hooks.sides.name);

describe("what the plugin adds to the sides", () => {
  it("lists the rail on the right after the items already there", () => {
    const other = { type: "acme/notes-ui/strip", side: "left" };
    expect(handler?.run([other])).toStrictEqual([
      other,
      { type: "pico/message-rail-ui/rail", side: "right" },
    ]);
  });
});
