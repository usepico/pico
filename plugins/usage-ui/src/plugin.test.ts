import { describe, expect, it } from "@effect/vitest";
import { ConversationUi } from "@usepico/conversation-ui/api";
import usageUi from "@usepico/usage-ui/ui";

const copy = { type: "pico/conversation-ui/copy" };
const time = { type: "pico/conversation-ui/time" };
const readAloud = { type: "acme/speech-ui/read-aloud" };
const usage = { type: "pico/usage-ui/usage" };

const handler = usageUi.hooks.find(({ hook }) => hook === ConversationUi.hooks.footer.name);

describe("what the plugin adds to the footer", () => {
  it("lists its item just before the time, and at the end when there is no time", () => {
    expect(handler?.run([copy, time, readAloud])).toStrictEqual([copy, usage, time, readAloud]);
    expect(handler?.run([readAloud, time])).toStrictEqual([readAloud, usage, time]);
    expect(handler?.run([copy, readAloud])).toStrictEqual([copy, readAloud, usage]);
  });
});
