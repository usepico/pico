import { describe, expect, it } from "@effect/vitest";
import { Seq, SessionId } from "@usepico/transcript/api";
import { markOf } from "./mark.ts";

const base = {
  session: SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1"),
  archived: false,
  running: false,
  paused: false,
  needsUser: false,
  end: null,
  lastMessage: null,
};

describe("markOf", () => {
  it("is paused for a paused session, which is also running, and none for an archived one", () => {
    expect(markOf({ ...base, running: true, paused: true }, Seq.make(0))).toBe("paused");
    expect(markOf({ ...base, running: true }, Seq.make(0))).toBe("running");
    expect(
      markOf({ ...base, running: true, paused: true, archived: true }, Seq.make(0)),
    ).toBeNull();
  });

  it("keeps needs you over paused, and paused over a failed or unread end", () => {
    expect(markOf({ ...base, running: true, paused: true, needsUser: true }, Seq.make(0))).toBe(
      "needs you",
    );
    expect(markOf({ ...base, running: true, paused: true, end: null }, Seq.make(0))).toBe("paused");
    const failed = { seq: Seq.make(5), tag: "Failed" } as const;
    expect(markOf({ ...base, running: true, paused: true, end: failed }, Seq.make(0))).toBe(
      "paused",
    );
  });
});
