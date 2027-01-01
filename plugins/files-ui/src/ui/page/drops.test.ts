import { describe, expect, it } from "@effect/vitest";
import { dropsView } from "./drops.ts";

const found = {
  _tag: "Seen",
  state: { _tag: "Found" },
  viewers: [],
} as unknown as Parameters<typeof dropsView>[2];
const offline = { _tag: "Offline", reason: "not connected" } as unknown as typeof found;
const missing = {
  _tag: "Seen",
  state: { _tag: "Missing" },
  viewers: [],
} as unknown as typeof found;

describe("dropsView", () => {
  it("is true when the answer that showed a view is followed by one that shows none, for the same path", () => {
    expect(dropsView({ path: "/a", seen: found }, "/a", offline)).toBe(true);
    expect(dropsView({ path: "/a", seen: found }, "/a", missing)).toBe(true);
  });

  it("is false while a view stays, before any view was shown, and for another path", () => {
    expect(dropsView({ path: "/a", seen: found }, "/a", found)).toBe(false);
    expect(dropsView({ path: "/a", seen: offline }, "/a", offline)).toBe(false);
    expect(dropsView(null, "/a", offline)).toBe(false);
    expect(dropsView({ path: "/b", seen: found }, "/a", offline)).toBe(false);
  });
});
