import { describe, expect, it } from "vitest";
import * as Schema from "effect/Schema";
import { DeviceTree, type Host } from "@usepico/ui-api";
import { Tabs } from "@usepico/layout/device";

const alpha = { title: "Alpha", call: { action: "acme/alpha/view", input: {} } };
const beta = { title: "Beta", call: { action: "acme/beta/view", input: {} } };
const gamma = { title: "Gamma", call: { action: "acme/gamma/view", input: {} } };

// The value pico/layout keeps for a tab on the device: its action and input, as JSON.
const alphaKey = '["acme/alpha/view",{}]';
const betaKey = '["acme/beta/view",{}]';
const gammaKey = '["acme/gamma/view",{}]';

const hosted = (saved?: Schema.Json) => {
  const renders: Array<DeviceTree> = [];
  const calls: Array<unknown> = [];
  const saves: Array<Schema.Json> = [];
  const host: Host = {
    render: (tree) => renders.push(Schema.decodeSync(DeviceTree)(tree)),
    call: (id, call) => calls.push({ id, call }),
    saved,
    save: (value) => saves.push(value),
  };
  const last = () => {
    const tree = renders.at(-1);
    if (tree === undefined) throw new Error("Tabs rendered nothing");
    return tree;
  };
  return { host, renders, calls, saves, last };
};

const childrenOf = (tree: DeviceTree): ReadonlyArray<DeviceTree> =>
  typeof tree !== "string" && "c" in tree ? (tree.c ?? []) : [];

const nodes = (tree: DeviceTree): ReadonlyArray<Exclude<DeviceTree, string>> =>
  typeof tree === "string" ? [] : [tree, ...childrenOf(tree).flatMap(nodes)];

const subscribes = (tree: DeviceTree) =>
  nodes(tree).flatMap((node) => (node.t === "Subscribe" ? [node.p] : []));

const tabs = (tree: DeviceTree) =>
  nodes(tree).flatMap((node) =>
    node.t === "Pressable" ? [{ label: node.p.label, event: node.p.onPress.event }] : [],
  );

const highlighted = (tree: DeviceTree) =>
  nodes(tree).flatMap((node) =>
    node.t === "Pressable" && (node.p.style?.backgroundColor ?? "transparent") !== "transparent"
      ? [node.p.label]
      : [],
  );

const texts = (tree: DeviceTree): ReadonlyArray<string> =>
  typeof tree === "string" ? [tree] : childrenOf(tree).flatMap(texts);

const eventOf = (tree: DeviceTree, label: string) => {
  const found = tabs(tree).find((tab) => tab.label === label);
  if (found === undefined) throw new Error(`no tab is labelled ${label}`);
  return found.event;
};

describe("Tabs", () => {
  it("renders a text and subscribes to nothing when there are no views", () => {
    const { host, renders } = hosted();
    Tabs({ views: [] }, host);
    const [first] = renders;
    expect(first).toBeDefined();
    if (first === undefined) return;
    expect(nodes(first).some((node) => node.t === "Text")).toBe(true);
    expect(subscribes(first)).toStrictEqual([]);
  });

  it("renders a tab labelled with each view's title, in order, and shows the first view with its tab selected", () => {
    const { host, last } = hosted();
    Tabs({ views: [alpha, beta] }, host);
    expect(tabs(last()).map((tab) => tab.label)).toStrictEqual(["Alpha", "Beta"]);
    expect(texts(last())).toStrictEqual(["Alpha", "Beta"]);
    expect(subscribes(last())).toStrictEqual([alpha.call]);
    expect(highlighted(last())).toStrictEqual(["Alpha"]);
  });

  it("subscribes to the view whose tab is pressed, and calls no action", () => {
    const { host, last, calls } = hosted();
    const instance = Tabs({ views: [alpha, beta] }, host);
    instance.dispatch(eventOf(last(), "Beta"));
    expect(subscribes(last())).toStrictEqual([beta.call]);
    instance.dispatch(eventOf(last(), "Alpha"));
    expect(subscribes(last())).toStrictEqual([alpha.call]);
    expect(calls).toStrictEqual([]);
  });

  it("keeps the pressed view when the views are reordered, and shows the first view once the pressed one is gone", () => {
    const { host, last } = hosted();
    const instance = Tabs({ views: [alpha, beta] }, host);
    instance.dispatch(eventOf(last(), "Beta"));
    instance.update({ views: [beta, alpha] });
    expect(tabs(last()).map((tab) => tab.label)).toStrictEqual(["Beta", "Alpha"]);
    expect(subscribes(last())).toStrictEqual([beta.call]);
    instance.update({ views: [alpha, gamma] });
    expect(subscribes(last())).toStrictEqual([alpha.call]);
  });

  it("keeps the view it fell back to when views are added before it later", () => {
    const { host, last } = hosted();
    const instance = Tabs({ views: [alpha, beta] }, host);
    instance.dispatch(eventOf(last(), "Beta"));
    instance.update({ views: [alpha] });
    instance.update({ views: [gamma, beta, alpha] });
    expect(subscribes(last())).toStrictEqual([alpha.call]);
  });

  it("keeps the pressed view when its input comes back with the same content in another key order", () => {
    const { host, last } = hosted();
    const page = (input: { readonly [key: string]: Schema.Json }) => ({
      title: "Page",
      call: { action: "acme/beta/view", input },
    });
    const instance = Tabs({ views: [alpha, page({ outer: { x: 1, y: 2 }, at: 0 })] }, host);
    instance.dispatch(eventOf(last(), "Page"));
    const reordered = page({ at: 0, outer: { y: 2, x: 1 } });
    instance.update({ views: [alpha, reordered] });
    expect(subscribes(last())).toStrictEqual([reordered.call]);
  });

  it("ignores a press on a tab whose view is gone, and saves only the pressed tab that is listed", () => {
    const { host, renders, last, saves } = hosted();
    const instance = Tabs({ views: [alpha, beta] }, host);
    const stale = eventOf(last(), "Beta");
    instance.update({ views: [alpha, gamma] });
    instance.dispatch(eventOf(last(), "Gamma"));
    instance.dispatch(stale);
    expect(renders).toHaveLength(3);
    expect(subscribes(last())).toStrictEqual([gamma.call]);
    expect(saves).toStrictEqual([gammaKey]);
  });

  it("tells views apart by their calls, not their titles", () => {
    const { host, last } = hosted();
    const other = { title: "Alpha", call: { action: "acme/alpha/view", input: { page: 2 } } };
    const instance = Tabs({ views: [alpha, other] }, host);
    const [, second] = tabs(last());
    if (second === undefined) throw new Error("Tabs rendered one tab");
    instance.dispatch(second.event);
    expect(subscribes(last())).toStrictEqual([other.call]);
  });

  it("renders nothing more once it is disposed", () => {
    const { host, renders, last } = hosted();
    const instance = Tabs({ views: [alpha, beta] }, host);
    const event = eventOf(last(), "Beta");
    instance.dispose();
    instance.dispatch(event);
    instance.update({ views: [beta] });
    expect(renders).toHaveLength(1);
  });

  it("ignores an event it did not name", () => {
    const { host, renders } = hosted();
    const instance = Tabs({ views: [alpha, beta] }, host);
    instance.dispatch('choose:["acme/beta/view",{}]');
    expect(renders).toHaveLength(1);
  });

  it("shows the saved view from its first render, wherever it is listed, with its tab selected, and never subscribes to the first view", () => {
    const listedFirst = hosted(betaKey);
    Tabs({ views: [beta, alpha] }, listedFirst.host);
    expect(listedFirst.renders.flatMap(subscribes)).toStrictEqual([beta.call]);
    expect(listedFirst.renders.map(highlighted)).toStrictEqual([["Beta"]]);
    const { host, renders, last } = hosted(betaKey);
    const instance = Tabs({ views: [alpha, gamma, beta] }, host);
    expect(renders.flatMap(subscribes)).toStrictEqual([beta.call]);
    expect(renders.map(highlighted)).toStrictEqual([["Beta"]]);
    expect(texts(last())).toStrictEqual(["Alpha", "Gamma", "Beta"]);
    instance.dispatch(eventOf(last(), "Alpha"));
    expect(subscribes(last())).toStrictEqual([alpha.call]);
    expect(highlighted(last())).toStrictEqual(["Alpha"]);
  });

  it("saves the key of each pressed tab, even the shown one, and saves nothing at mount or when it falls back", () => {
    const { host, last, saves } = hosted();
    const instance = Tabs({ views: [alpha, beta] }, host);
    instance.update({ views: [beta, alpha] });
    instance.dispatch(eventOf(last(), "Beta"));
    instance.dispatch(eventOf(last(), "Alpha"));
    instance.dispatch(eventOf(last(), "Alpha"));
    instance.update({ views: [beta, gamma] });
    instance.dispatch("choose:x");
    expect(saves).toStrictEqual([betaKey, alphaKey, alphaKey]);
  });

  it("saves a key that finds the pressed tab at the next mount when its input comes back with the same content in another key order", () => {
    const page = (input: { readonly [key: string]: Schema.Json }) => ({
      title: "Page",
      call: { action: "acme/beta/view", input },
    });
    const before = hosted();
    const instance = Tabs({ views: [alpha, page({ z: 1, a: 2 })] }, before.host);
    instance.dispatch(eventOf(before.last(), "Page"));
    expect(before.saves).toHaveLength(1);
    const reordered = page({ a: 2, z: 1 });
    const after = hosted(before.saves[0]);
    Tabs({ views: [alpha, reordered] }, after.host);
    expect(after.renders.flatMap(subscribes)).toStrictEqual([reordered.call]);
    expect(after.renders.map(highlighted)).toStrictEqual([["Page"]]);
  });

  it("shows the first view and saves nothing when the saved value is not a string or names no view", () => {
    const junk: ReadonlyArray<Schema.Json> = [42, null, { key: betaKey }, [betaKey], "Beta", ""];
    for (const saved of junk) {
      const { host, renders, saves } = hosted(saved);
      expect(() => Tabs({ views: [alpha, beta] }, host)).not.toThrow();
      expect(renders.flatMap(subscribes)).toStrictEqual([alpha.call]);
      expect(renders.map(highlighted)).toStrictEqual([["Alpha"]]);
      expect(saves).toStrictEqual([]);
    }
    const { host, renders } = hosted(betaKey);
    Tabs({ views: [alpha, beta] }, host);
    expect(renders.flatMap(subscribes)).toStrictEqual([beta.call]);
  });

  it("saves the first view when its tab is pressed while the saved view is not listed", () => {
    const { host, last, saves } = hosted(betaKey);
    const instance = Tabs({ views: [alpha] }, host);
    expect(subscribes(last())).toStrictEqual([alpha.call]);
    expect(saves).toStrictEqual([]);
    instance.dispatch(eventOf(last(), "Alpha"));
    expect(saves).toStrictEqual([alphaKey]);
  });

  it("uses the saved view at mount only: when the shown view goes, it shows the first view even if the saved one is listed", () => {
    const { host, last } = hosted(betaKey);
    const instance = Tabs({ views: [alpha, beta] }, host);
    expect(subscribes(last())).toStrictEqual([beta.call]);
    instance.update({ views: [alpha] });
    expect(subscribes(last())).toStrictEqual([alpha.call]);
    instance.update({ views: [gamma, beta] });
    expect(subscribes(last())).toStrictEqual([gamma.call]);
  });

  it("throws on props that hold no list of views, each a title and a call", () => {
    const host: Host = {
      render: () => undefined,
      call: () => undefined,
      saved: undefined,
      save: () => undefined,
    };
    const notes = { title: "Notes", call: { action: "notes", input: {} } };
    expect(() => Tabs({ views: "Alpha" }, host)).toThrow();
    expect(() => Tabs({ views: [notes] }, host)).toThrow();
    const instance = Tabs({ views: [alpha] }, host);
    expect(() => instance.update({ views: [alpha, notes] })).toThrow();
  });
});
