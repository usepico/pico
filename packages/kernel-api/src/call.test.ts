import { describe, expect, it } from "vitest";
import { ActionFailed } from "@usepico/kernel-api";

describe("ActionFailed.failed", () => {
  it("fails with the Failed reason, whose message is the error's message", () => {
    const failed = ActionFailed.failed("the printer is out of paper");
    expect(failed.reason._tag).toBe("Failed");
    expect(failed.reason.message).toBe("the printer is out of paper");
    expect(failed.message).toBe("the printer is out of paper");
  });
});
