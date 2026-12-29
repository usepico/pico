import { describe, expect, it } from "@effect/vitest";
import { begin, chosen, step, without } from "@usepico/ui-desktop/recent-walk";

const ids = ["a", "b", "c"];

const begun = (...args: Parameters<typeof begin>) => {
  const walk = begin(...args);
  if (walk === undefined) throw new Error("no walk begins");
  return walk;
};

describe("the walk through the list", () => {
  it("starts on the tab used before, or on the oldest one when it goes back", () => {
    expect(chosen(begun(ids, "a", 1))).toBe("b");
    expect(chosen(begun(ids, "a", -1))).toBe("c");
  });

  it("starts on the most recent tab, or the oldest one when it goes back, with no tab in use", () => {
    expect(chosen(begun(ids, undefined, 1))).toBe("a");
    expect(chosen(begun(ids, undefined, -1))).toBe("c");
  });

  it("has nowhere to go with no tab or only the one in use", () => {
    expect(begin([], undefined, 1)).toBeUndefined();
    expect(begin(["a"], "a", 1)).toBeUndefined();
    expect(begin(["a"], undefined, 1)).toBeDefined();
  });

  it("moves in both directions and wraps", () => {
    const first = begun(ids, "a", 1);
    expect(chosen(step(first, 1))).toBe("c");
    expect(chosen(step(step(first, 1), 1))).toBe("a");
    expect(chosen(step(first, -1))).toBe("a");
    expect(chosen(step(step(first, -1), -1))).toBe("c");
  });

  it("drops the tabs that are gone and passes the choice on from a chosen one that is", () => {
    const walk = { ids, at: 1, used: "a" };
    expect(without(walk, (id) => id !== "b")).toStrictEqual({ ids: ["a", "c"], at: 1, used: "a" });
    expect(without({ ...walk, at: 2 }, (id) => id !== "c")).toStrictEqual({
      ids: ["a", "b"],
      at: 0,
      used: "a",
    });
    expect(without(walk, () => true)).toStrictEqual(walk);
  });

  it("ends when no tab other than the one in use is left", () => {
    expect(without({ ids, at: 1, used: "a" }, (id) => id === "a")).toBeUndefined();
    expect(without({ ids, at: 1, used: undefined }, () => false)).toBeUndefined();
  });
});
