import { describe, expect, it } from "@effect/vitest";
import {
  callerOf,
  decide,
  GroupId,
  localPanel,
  type PanelState,
  panelId,
  type SpaceState,
  spaceFor,
  TabId,
} from "@usepico/ui-desktop/open";
import { identityOf } from "@usepico/ui-page/tab";

const g = (id: string) => GroupId.make(id);
const t = (id: string) => TabId.make(id);

const tabOf = (feature: string, props: unknown) => ({
  feature,
  identity: identityOf({ feature, props }),
});
const list = tabOf("acme/todo/list", {});
const milk = tabOf("acme/todo/item", { id: "1" });
const dog = tabOf("acme/todo/item", { id: "2" });

const left: PanelState = {
  id: g("left"),
  active: t("t-list"),
  tabs: [{ id: t("t-list"), ...list }],
};
const right: PanelState = {
  id: g("right"),
  active: t("t-milk"),
  tabs: [{ id: t("t-milk"), ...milk }],
};
const empty: PanelState = { id: g("empty"), active: undefined, tabs: [] };

describe("where Layout.open puts a tab", () => {
  it("focuses a tab of the current Space with the same Feature and props, whatever the place asked for, except a new Space", () => {
    for (const where of ["tab", "beside", "replace", "reuse", "reveal"] as const)
      expect(decide([left, right], { ...milk, where, caller: t("t-list") })).toStrictEqual({
        _tag: "Focus",
        tab: "t-milk",
      });
    expect(decide([left, right], { ...milk, where: "space", caller: t("t-list") })).toStrictEqual({
      _tag: "NewSpace",
    });
  });

  it("adds a tab to the most recently focused Panel, or to the Panel whose + menu asked", () => {
    expect(decide([right, left], { ...dog, where: "reveal", caller: null })).toStrictEqual({
      _tag: "Add",
      panel: "right",
    });
    expect(decide([right, left], { ...dog, where: "tab", caller: t("t-list") })).toStrictEqual({
      _tag: "Add",
      panel: "right",
    });
    expect(
      decide([right, left], { ...dog, where: "tab", caller: null, into: g("left") }),
    ).toStrictEqual({ _tag: "Add", panel: "left" });
  });

  it("puts a tab beside its caller in the most recently focused other Panel, or splits the caller's Panel to the right when it has no other", () => {
    expect(
      decide([left, empty, right], { ...dog, where: "beside", caller: t("t-list") }),
    ).toStrictEqual({ _tag: "Add", panel: "empty" });
    expect(decide([left], { ...milk, where: "beside", caller: t("t-list") })).toStrictEqual({
      _tag: "SplitRight",
      panel: "left",
    });
  });

  it("puts a tab beside the Panel with a tab of its Feature, or beside the most recently focused Panel when none has one, for a caller in no Panel, and fills the only Panel while it is empty", () => {
    const beside = (panels: Parameters<typeof decide>[0]) =>
      decide(panels, { ...dog, where: "beside", caller: null });
    expect(beside([right, left])).toStrictEqual({ _tag: "Add", panel: "left" });
    expect(beside([left, right])).toStrictEqual({ _tag: "Add", panel: "left" });
    expect(beside([left, empty])).toStrictEqual({ _tag: "Add", panel: "empty" });
    expect(beside([right])).toStrictEqual({ _tag: "SplitRight", panel: "right" });
    expect(beside([left])).toStrictEqual({ _tag: "SplitRight", panel: "left" });
    expect(beside([empty])).toStrictEqual({ _tag: "Add", panel: "empty" });
    const eggs = { id: t("t-eggs"), ...tabOf("acme/todo/item", { id: "3" }) };
    expect(
      beside([{ id: g("far"), active: t("t-eggs"), tabs: [eggs] }, right, left]),
    ).toStrictEqual({
      _tag: "Add",
      panel: "right",
    });
  });

  it("shows the new tab in its caller's place, or adds it as a tab when the caller is no tab of the current Space", () => {
    expect(decide([right, left], { ...dog, where: "replace", caller: t("t-list") })).toStrictEqual({
      _tag: "Replace",
      tab: "t-list",
    });
    expect(decide([right, left], { ...dog, where: "replace", caller: t("t-gone") })).toStrictEqual({
      _tag: "Add",
      panel: "right",
    });
  });

  it("shows the new tab in the place of one with the same Feature, in the most recently focused Panel that has one and its active tab first, or beside its caller when there is none", () => {
    const reuse = (panels: Parameters<typeof decide>[0]) =>
      decide(panels, { ...dog, where: "reuse", caller: t("t-list") });
    const eggs = { id: t("t-eggs"), ...tabOf("acme/todo/item", { id: "3" }) };
    const both = [{ id: t("t-milk"), ...milk }, eggs, { id: t("t-other"), ...list }];
    expect(reuse([left, right])).toStrictEqual({ _tag: "Replace", tab: "t-milk" });
    expect(reuse([{ id: g("far"), active: t("t-eggs"), tabs: [eggs] }, left, right])).toStrictEqual(
      {
        _tag: "Replace",
        tab: "t-eggs",
      },
    );
    expect(reuse([{ id: g("both"), active: t("t-milk"), tabs: both }])).toStrictEqual({
      _tag: "Replace",
      tab: "t-milk",
    });
    expect(reuse([{ id: g("both"), active: t("t-other"), tabs: both }])).toStrictEqual({
      _tag: "Replace",
      tab: "t-eggs",
    });
    expect(reuse([left, empty])).toStrictEqual({ _tag: "Add", panel: "empty" });
    expect(reuse([left])).toStrictEqual({ _tag: "SplitRight", panel: "left" });
  });

  it("adds a tab asked for with reuse to the most recently focused Panel when no tab has its Feature and its caller is in no Panel", () => {
    for (const panels of [[left], [left, empty], [empty]] as const)
      expect(decide(panels, { ...dog, where: "reuse", caller: null })).toStrictEqual({
        _tag: "Add",
        panel: panels[0].id,
      });
  });

  it("takes the open tab a command names as the caller of its request, unless the request has a caller that is an open tab", () => {
    const panels = [right, left] as const;
    expect(callerOf(panels, null, list.identity)).toBe("t-list");
    expect(callerOf(panels, "t-milk", list.identity)).toBe("t-milk");
    expect(callerOf(panels, "bar:keys", list.identity)).toBe("t-list");
    expect(callerOf(panels, "bar:keys", undefined)).toBeNull();
    expect(callerOf(panels, null, "acme/todo/gone")).toBeNull();
    expect(callerOf(panels, null, undefined)).toBeNull();
  });
});

// Layouts saved before ids were generated number the Panels of each Space from 1, so both Spaces have a Panel "1".
const one = (id: string, tabs: PanelState["tabs"] = []): PanelState => ({
  id: g(id),
  active: tabs[0]?.id,
  tabs,
});
const spaceA: SpaceState = {
  id: "space-1",
  panels: [one("1", [{ id: t("t-list"), ...list }]), one("2")],
};
const spaceB: SpaceState = {
  id: "space-2",
  panels: [one("1"), one("2", [{ id: t("t-milk"), ...milk }])],
};

describe("the Panel a request names", () => {
  it("is one Panel of the whole window, so the same number in two Spaces is two Panels", () => {
    expect(panelId("space-1", g("1"))).not.toBe(panelId("space-2", g("1")));
    expect(localPanel(spaceA, panelId("space-1", g("1")))).toBe("1");
    expect(localPanel(spaceA, panelId("space-2", g("1")))).toBeUndefined();
    expect(localPanel(spaceB, panelId("space-2", g("1")))).toBe("1");
    expect(localPanel(spaceB, panelId("space-1", g("2")))).toBeUndefined();
  });

  it("is not found once its Panel is gone, or when no Panel is named", () => {
    expect(localPanel(spaceA, panelId("space-1", g("7")))).toBeUndefined();
    expect(localPanel(spaceA, undefined)).toBeUndefined();
  });

  it("opens in its own Space, also when another Space is the current one", () => {
    const into = panelId("space-1", g("1"));
    const request = { ...dog, where: "tab" as const, into };
    expect(spaceFor([spaceA, spaceB], spaceB, request)).toBe(spaceA);
    expect(spaceFor([spaceA, spaceB], spaceA, request)).toBe(spaceA);
    expect(spaceFor([spaceA, spaceB], spaceB, { ...dog, where: "reveal", into })).toBe(spaceA);
  });

  it("opens in the current Space when its Panel is gone, and ignores it for the places that start from the caller", () => {
    const gone = panelId("space-1", g("7"));
    expect(spaceFor([spaceA, spaceB], spaceB, { ...dog, where: "tab", into: gone })).toBe(spaceB);
    expect(spaceFor([spaceA, spaceB], spaceB, { ...dog, where: "reveal", into: gone })).toBe(
      spaceB,
    );
    const into = panelId("space-1", g("1"));
    for (const where of ["beside", "replace", "reuse", "space"] as const)
      expect(spaceFor([spaceA, spaceB], spaceB, { ...dog, where, into })).toBe(spaceB);
  });

  it("reveals the Space that shows the tab already, before the Space of the Panel named", () => {
    const into = panelId("space-1", g("2"));
    expect(spaceFor([spaceA, spaceB], spaceA, { ...milk, where: "reveal", into })).toBe(spaceB);
    expect(spaceFor([spaceA, spaceB], spaceB, { ...milk, where: "reveal", into })).toBe(spaceB);
    expect(spaceFor([spaceA, spaceB], spaceB, { ...list, where: "reveal", into })).toBe(spaceA);
  });
});
