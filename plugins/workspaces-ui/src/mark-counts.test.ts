import { describe, expect, it } from "@effect/vitest";
import { SessionId } from "@usepico/transcript/api";
import { markCounts } from "./fold.ts";
import { isAsking } from "./groups.ts";

const listed = (mark: "needs you" | "paused" | "running" | "failed" | "unread" | null) =>
  ({
    id: SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1"),
    title: "Title",
    mark,
  }) as never;

describe("the counts in a group heading", () => {
  it("put Paused just before Running, after Needs you, Failed and Unread", () => {
    const sessions = ["running", "paused", "paused", "unread", "failed", "needs you", null].map(
      (mark) => listed(mark as never),
    );
    expect(markCounts(sessions)).toStrictEqual([
      { mark: "needs you", count: 1 },
      { mark: "failed", count: 1 },
      { mark: "unread", count: 1 },
      { mark: "paused", count: 2 },
      { mark: "running", count: 1 },
    ]);
  });

  it("keep a paused session out of the group that asks", () => {
    expect(isAsking(listed("paused"))).toBe(false);
  });
});
