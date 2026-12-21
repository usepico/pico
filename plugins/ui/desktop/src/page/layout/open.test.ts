import { describe, expect, it } from "@effect/vitest";
import { decide, identityOf, type PanelState } from "@usepico/ui-desktop/open";

const list = identityOf({ feature: "acme/todo/list", props: {} });
const milk = identityOf({ feature: "acme/todo/item", props: { id: "1" } });
const dog = identityOf({ feature: "acme/todo/item", props: { id: "2" } });

const left: PanelState = { id: "left", tabs: [{ id: "t-list", identity: list }] };
const right: PanelState = { id: "right", tabs: [{ id: "t-milk", identity: milk }] };
const empty: PanelState = { id: "empty", tabs: [] };

describe("where Layout.open puts a tab", () => {
  it("is the same tab when the Feature and props are the same, whatever the order of the props' keys", () => {
    expect(identityOf({ feature: "f", props: { a: 1, b: { c: 2, d: [3] } } })).toBe(
      identityOf({ feature: "f", props: { b: { d: [3], c: 2 }, a: 1 } }),
    );
    expect(identityOf({ feature: "f", props: { id: "1" } })).not.toBe(
      identityOf({ feature: "g", props: { id: "1" } }),
    );
  });

  it("focuses a tab of the current Space with the same Feature and props, whatever the place asked for, except a new Space", () => {
    for (const where of ["tab", "beside", "replace"] as const)
      expect(decide([left, right], { identity: milk, where, caller: "t-list" })).toStrictEqual({
        _tag: "Focus",
        tab: "t-milk",
      });
    expect(
      decide([left, right], { identity: milk, where: "space", caller: "t-list" }),
    ).toStrictEqual({ _tag: "NewSpace" });
  });

  it("adds a tab to the most recently focused Panel, or to the Panel whose + menu asked", () => {
    expect(decide([right, left], { identity: dog, where: "tab", caller: "t-list" })).toStrictEqual({
      _tag: "Add",
      panel: "right",
    });
    expect(
      decide([right, left], { identity: dog, where: "tab", caller: null, into: "left" }),
    ).toStrictEqual({ _tag: "Add", panel: "left" });
  });

  it("puts a tab beside its caller in the most recently focused other Panel, or splits the caller's Panel to the right when it has no other", () => {
    expect(
      decide([left, empty, right], { identity: dog, where: "beside", caller: "t-list" }),
    ).toStrictEqual({ _tag: "Add", panel: "empty" });
    expect(decide([left], { identity: milk, where: "beside", caller: "t-list" })).toStrictEqual({
      _tag: "SplitRight",
      panel: "left",
    });
    expect(decide([right, left], { identity: dog, where: "beside", caller: null })).toStrictEqual({
      _tag: "Add",
      panel: "right",
    });
  });

  it("shows the new tab in its caller's place, or adds it as a tab when the caller is no tab of the current Space", () => {
    expect(
      decide([right, left], { identity: dog, where: "replace", caller: "t-list" }),
    ).toStrictEqual({ _tag: "Replace", tab: "t-list" });
    expect(
      decide([right, left], { identity: dog, where: "replace", caller: "t-gone" }),
    ).toStrictEqual({ _tag: "Add", panel: "right" });
  });
});
