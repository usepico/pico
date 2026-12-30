import { describe, expect, it } from "@effect/vitest";
import { ConversationUi } from "@usepico/conversation-ui/api";
import usageUi from "@usepico/usage-ui/ui";

describe("what the plugin adds to the footer", () => {
  it("lists its item after the items other plugins listed", () => {
    const handler = usageUi.hooks.find(({ hook }) => hook === ConversationUi.hooks.footer.name);
    expect(handler?.run([{ type: "acme/speech-ui/read-aloud" }])).toStrictEqual([
      { type: "acme/speech-ui/read-aloud" },
      { type: "pico/usage-ui/usage" },
    ]);
  });
});
