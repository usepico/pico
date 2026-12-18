import { describe, expect, it } from "vitest";
import * as Schema from "effect/Schema";
import { type Call, DeviceTree, type Host, type Modifiers } from "@usepico/ui-api";
import { Tabs } from "@usepico/layout/device";

const note = (id: string): Call => ({ action: "acme/notes/note", input: { id } });
const beta: Call = { action: "acme/beta/view", input: {} };
const inspect: Call = { action: "acme/tools/inspect", input: {} };
const opener: Call = { action: "acme/opener/list", input: {} };

const catalog = [
  { title: "Notes", call: note("1"), kind: "document", label: "acme/notes/title" },
  { title: "Beta", call: beta },
  { title: "Inspector", call: inspect, kind: "tool" },
  { title: "Opener", call: opener, kind: "document" },
] as const;

const slot = (name: string): Call => ({ action: "pico/ui/slot", input: { slot: name } });

type Node = Exclude<DeviceTree, string>;

const childrenOf = (tree: DeviceTree): ReadonlyArray<DeviceTree> =>
  typeof tree !== "string" && "c" in tree ? (tree.c ?? []) : [];

const nodes = (tree: DeviceTree): ReadonlyArray<Node> =>
  typeof tree === "string" ? [] : [tree, ...childrenOf(tree).flatMap(nodes)];

const texts = (tree: DeviceTree): ReadonlyArray<string> =>
  typeof tree === "string" ? [tree] : childrenOf(tree).flatMap(texts);

const subscribes = (tree: DeviceTree) =>
  nodes(tree).flatMap((node) => (node.t === "Subscribe" ? [node.p] : []));

const views = (tree: DeviceTree) =>
  subscribes(tree).filter((call) => call.action !== "pico/ui/slot");

const keyed = (tree: DeviceTree, prefix: string) =>
  nodes(tree).filter((node) => node.t === "View" && node.k?.startsWith(prefix));

const styleOf = (node: Node | undefined) => (node?.t === "View" ? node.p?.style : undefined);

const selected = (node: Node) =>
  (styleOf(node)?.backgroundColor ?? "transparent") !== "transparent";

const labels = (tree: DeviceTree) =>
  nodes(tree).flatMap((node) => (node.t === "Pressable" ? [node.p.label] : []));

const launcherItems = (tree: DeviceTree) =>
  nodes(tree).flatMap((node) =>
    node.t === "Pressable" && node.p.onPress.event.startsWith("launch:") ? [node.p.label] : [],
  );

// Each Pane as the user sees it: its tab titles, the selected one, whether it has the focus, and
// what its content shows.
const panes = (tree: DeviceTree) =>
  keyed(tree, "pane:").map((pane) => {
    const tabs = keyed(pane, "tab:");
    return {
      tabs: tabs.map((tab) => labels(tab)[0]),
      active: tabs.filter(selected).map((tab) => labels(tab)[0]),
      focused: styleOf(pane)?.borderColor === "$ring",
      shows:
        views(pane)[0] ??
        (subscribes(pane).length > 0
          ? "launcher"
          : texts(pane).find((each) => each.includes("not available"))),
    };
  });

const spaces = (tree: DeviceTree) =>
  keyed(tree, "space:").map((space) => {
    const name = texts(space)[0] ?? "";
    return selected(space) ? `[${name}]` : name;
  });

const switcher = (tree: DeviceTree) => {
  const list = nodes(tree).find((node) => node.k === "switcher");
  if (list === undefined) return undefined;
  return keyed(list, "recent:").map((item) => {
    const title = texts(item).join("");
    return selected(item) ? `[${title}]` : title;
  });
};

const bindingsOf = (tree: DeviceTree) =>
  typeof tree === "object" && tree.t === "Keys" ? tree.p.bindings : [];

const plain: Modifiers = { meta: false, shift: false, alt: false, ctrl: false };

// A Host that records what the component renders, saves and asks; until told to stop, it answers
// each label query the way acme/notes/title does: Note and the id.
const mount = (
  options: {
    readonly saved?: Schema.Json | undefined;
    readonly props?: Schema.Json;
    readonly answering?: boolean;
  } = {},
) => {
  const renders: Array<DeviceTree> = [];
  const saves: Array<Schema.Json> = [];
  const asked: Array<{ readonly id: string; readonly call: Call }> = [];
  let answering = options.answering ?? true;
  const host: Host = {
    render: (tree) => renders.push(Schema.decodeSync(DeviceTree)(tree)),
    call: (id, call) => asked.push({ id, call }),
    saved: options.saved,
    save: (value) => saves.push(value),
  };
  const instance = Tabs(options.props ?? { views: catalog }, host);
  const answer = () => {
    if (!answering) return;
    for (const next of asked.splice(0)) {
      const id = next.call.input["id"];
      instance.result(next.id, {
        _tag: "Success",
        output: `Note ${typeof id === "string" ? id : "?"}`,
      });
    }
  };
  answer();
  const tree = () => {
    const last = renders.at(-1);
    if (last === undefined) throw new Error("Tabs rendered nothing");
    return last;
  };
  const eventOf = (label: string) => {
    const found = nodes(tree()).find((node) => node.t === "Pressable" && node.p.label === label);
    if (found?.t !== "Pressable") throw new Error(`nothing pressable is labelled ${label}`);
    return found.p.onPress.event;
  };
  return {
    instance,
    eventOf,
    renders,
    saves,
    asked,
    tree,
    stopAnswering: () => {
      answering = false;
    },
    open: (call: Call, modifiers: Partial<Modifiers> = {}) => {
      instance.dispatch("open", { call, modifiers: { ...plain, ...modifiers } });
      answer();
    },
    press: (label: string, modifiers: Partial<Modifiers> = {}) => {
      instance.dispatch(eventOf(label), { ...plain, ...modifiers });
      answer();
    },
    key: (event: string) => instance.dispatch(event, { key: "", repeat: false }),
    update: (props: Schema.Json) => {
      instance.update(props);
      answer();
    },
  };
};

const fresh = [{ tabs: ["New tab"], active: ["New tab"], focused: true, shows: "launcher" }];

describe("Tabs", () => {
  it("starts with one Space holding one Pane whose launcher lists the document views, draws the strip-end slot after the Space strip, subscribes to no view, and saves nothing", () => {
    const { tree, saves } = mount();
    expect(spaces(tree())).toStrictEqual(["[New Space]"]);
    expect(panes(tree())).toStrictEqual(fresh);
    expect(launcherItems(tree())).toStrictEqual(["Notes", "Beta", "Opener"]);
    expect(subscribes(tree())).toStrictEqual([
      slot("pico/layout/strip-end"),
      slot("pico/layout/launcher"),
    ]);
    expect(labels(tree()).indexOf("New Space")).toBeLessThan(labels(tree()).indexOf("New tab"));
    expect(saves).toStrictEqual([]);
  });

  it("opens a plain open in place of the launcher tab, then as a new tab of that Pane, shows only the active tab's view, and focuses a tab that already shows the call", () => {
    const { tree, open } = mount();
    open(note("1"));
    expect(panes(tree())).toStrictEqual([
      { tabs: ["Note 1"], active: ["Note 1"], focused: true, shows: note("1") },
    ]);
    open(note("2"));
    expect(panes(tree())).toStrictEqual([
      { tabs: ["Note 1", "Note 2"], active: ["Note 2"], focused: true, shows: note("2") },
    ]);
    expect(views(tree())).toStrictEqual([note("2")]);
    open({ action: "acme/notes/note", input: { id: "1" } });
    expect(panes(tree())).toStrictEqual([
      { tabs: ["Note 1", "Note 2"], active: ["Note 1"], focused: true, shows: note("1") },
    ]);
  });

  it("tells calls apart by their input, whatever the order of its keys", () => {
    const { tree, open } = mount();
    const page = (input: Call["input"]): Call => ({ action: "acme/beta/view", input });
    open(page({ outer: { x: 1, y: 2 }, at: 0 }));
    open(page({ at: 0, outer: { y: 2, x: 1 } }));
    expect(panes(tree())[0]?.tabs).toStrictEqual(["Beta"]);
    open(page({ at: 1 }));
    expect(panes(tree())[0]?.tabs).toStrictEqual(["Beta", "Beta"]);
  });

  it("opens with ⇧ in a new Pane to the right, with ⌘ in a new Space even when the call is open, and with ⌥ in place of the focused Pane's active tab", () => {
    const { tree, open, instance } = mount();
    open(note("1"));
    open(note("2"));
    open(note("3"), { shift: true });
    expect(panes(tree())).toStrictEqual([
      { tabs: ["Note 1", "Note 2"], active: ["Note 2"], focused: false, shows: note("2") },
      { tabs: ["Note 3"], active: ["Note 3"], focused: true, shows: note("3") },
    ]);
    const rows = nodes(tree()).filter(
      (node) => styleOf(node)?.flexDirection === "row" && keyed(node, "pane:").length === 2,
    );
    expect(rows.length).toBeGreaterThan(0);
    open(note("2"), { meta: true });
    expect(spaces(tree())).toStrictEqual(["Note 3", "[Note 2]"]);
    expect(panes(tree())).toStrictEqual([
      { tabs: ["Note 2"], active: ["Note 2"], focused: true, shows: note("2") },
    ]);
    open(note("1"), { alt: true });
    expect(panes(tree())).toStrictEqual([
      { tabs: ["Note 1"], active: ["Note 1"], focused: true, shows: note("1") },
    ]);
    instance.dispatch("space:s1");
    expect(views(tree())).toStrictEqual([note("2"), note("3")]);
  });

  it("opens a plain open in the Pane that last showed a document when the focused Pane shows a tool view", () => {
    const { tree, open } = mount();
    open(note("1"));
    open(inspect, { shift: true });
    open(note("2"));
    expect(panes(tree())).toStrictEqual([
      { tabs: ["Note 1", "Note 2"], active: ["Note 2"], focused: true, shows: note("2") },
      { tabs: ["Inspector"], active: ["Inspector"], focused: false, shows: inspect },
    ]);
  });

  it("opens an agent's open from the props as a plain open, once per id", () => {
    const { tree, update, press } = mount();
    update({ views: catalog, open: { id: "a", call: note("9") } });
    expect(panes(tree())[0]?.tabs).toStrictEqual(["Note 9"]);
    press("Close pane");
    update({ views: catalog, open: { id: "a", call: note("9") } });
    expect(panes(tree())).toStrictEqual([]);
    update({ views: catalog, open: { id: "b", call: note("9") } });
    expect(panes(tree())[0]?.tabs).toStrictEqual(["Note 9"]);
  });

  it("opens the open its props hold when it mounts", () => {
    const { tree } = mount({ props: { views: catalog, open: { id: "a", call: note("4") } } });
    expect(panes(tree())).toStrictEqual([
      { tabs: ["Note 4"], active: ["Note 4"], focused: true, shows: note("4") },
    ]);
  });

  it("opens a launcher item in place of its launcher tab, and with ⇧ beside it", () => {
    const { tree, press } = mount();
    press("Beta");
    expect(panes(tree())).toStrictEqual([
      { tabs: ["Beta"], active: ["Beta"], focused: true, shows: beta },
    ]);
    press("Split right");
    press("Opener", { shift: true });
    expect(panes(tree()).map((pane) => pane.tabs)).toStrictEqual([
      ["Beta"],
      ["New tab"],
      ["Opener"],
    ]);
  });

  it("opens the launcher item that was pressed when the views change before the press arrives", () => {
    const { tree, instance, eventOf, update } = mount();
    const pressed = eventOf("Beta");
    update({ views: [...catalog].reverse() });
    instance.dispatch(pressed, plain);
    expect(panes(tree())[0]?.shows).toStrictEqual(beta);
  });

  it("titles a tab with its view's label query answered for the tab's input, asks once per call, and shows the catalog title until it answers", () => {
    const { tree, open, asked, stopAnswering } = mount();
    open(note("7"));
    expect(panes(tree())[0]?.tabs).toStrictEqual(["Note 7"]);
    stopAnswering();
    open(note("8"));
    expect(asked).toStrictEqual([
      { id: expect.any(String), call: { action: "acme/notes/title", input: { id: "8" } } },
    ]);
    expect(panes(tree())[0]?.tabs).toStrictEqual(["Note 7", "Notes"]);
    open(beta);
    open(note("8"));
    expect(asked).toHaveLength(1);
  });

  it("lists the current Space's tabs but tool views on ⌃Tab, most recent first, moves on each Tab, switches on releasing ⌃, and stays on Escape", () => {
    const { tree, open, key } = mount();
    open(note("1"));
    open(note("2"));
    open(note("3"));
    open(inspect, { shift: true });
    key("cycle-next");
    key("cycle-next");
    expect(switcher(tree())).toStrictEqual(["Note 3", "Note 2", "[Note 1]"]);
    key("cycle-commit");
    expect(switcher(tree())).toBeUndefined();
    expect(panes(tree())[0]).toStrictEqual({
      tabs: ["Note 1", "Note 2", "Note 3"],
      active: ["Note 1"],
      focused: true,
      shows: note("1"),
    });
    key("cycle-next");
    key("cycle-prev");
    key("cycle-prev");
    expect(switcher(tree())).toStrictEqual(["Note 1", "Note 3", "[Note 2]"]);
    key("cycle-cancel");
    expect(switcher(tree())).toBeUndefined();
    key("cycle-commit");
    expect(panes(tree())[0]?.active).toStrictEqual(["Note 1"]);
  });

  it("draws the ⌃Tab list above the Panes, and binds Escape, with ⌃ and ⇧ held or not, only while it shows", () => {
    const { tree, open, key } = mount();
    open(note("1"));
    open(note("2"));
    const cancels = () => bindingsOf(tree()).filter((binding) => binding.event === "cycle-cancel");
    expect(cancels()).toStrictEqual([]);
    expect(bindingsOf(tree())).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ keys: "Control+Tab", event: "cycle-next" }),
        expect.objectContaining({ keys: "Control+Shift+Tab", event: "cycle-prev" }),
        expect.objectContaining({ keys: "Control", on: "keyup", event: "cycle-commit" }),
        expect.objectContaining({ keys: "Alt+Digit2", event: "space-at:2" }),
        expect.objectContaining({ keys: "$mod+w", event: "close-active" }),
        expect.objectContaining({ keys: "$mod+t", event: "new-tab" }),
      ]),
    );
    key("cycle-next");
    expect(cancels()).toStrictEqual([
      { keys: "[Control]+[Shift]+Escape", event: "cycle-cancel", inInputs: true },
    ]);
    const overlay = nodes(tree()).find((node) => styleOf(node)?.position === "absolute");
    expect(styleOf(overlay)?.zIndex).toBeGreaterThan(0);
  });

  it("drops a closed tab from the ⌃Tab list", () => {
    const { tree, open, key, press } = mount();
    open(note("1"));
    open(note("2"));
    open(note("3"));
    press("Close Note 2");
    key("cycle-next");
    expect(switcher(tree())).toStrictEqual(["Note 3", "[Note 1]"]);
  });

  it("switches Spaces with ⌥1…⌥9, closes the active tab with ⌘W, and opens a launcher tab with ⌘T", () => {
    const { tree, open, key } = mount();
    open(note("1"));
    open(note("2"), { meta: true });
    key("space-at:1");
    expect(spaces(tree())).toStrictEqual(["[Note 1]", "Note 2"]);
    key("space-at:2");
    expect(spaces(tree())).toStrictEqual(["Note 1", "[Note 2]"]);
    key("space-at:3");
    expect(spaces(tree())).toStrictEqual(["Note 1", "[Note 2]"]);
    key("new-tab");
    expect(panes(tree())).toStrictEqual([
      { tabs: ["Note 2", "New tab"], active: ["New tab"], focused: true, shows: "launcher" },
    ]);
    key("close-active");
    key("close-active");
    expect(panes(tree())).toStrictEqual([]);
    expect(launcherItems(tree())).toStrictEqual(["Notes", "Beta", "Opener"]);
  });

  it("keeps the focus in its Pane, on the tab the Pane showed before, when the focused tab closes", () => {
    const { tree, open, press } = mount();
    open(note("1"));
    open(note("2"));
    open(note("3"), { shift: true });
    press("Note 1");
    press("Close Note 1");
    expect(panes(tree())).toStrictEqual([
      { tabs: ["Note 2"], active: ["Note 2"], focused: true, shows: note("2") },
      { tabs: ["Note 3"], active: ["Note 3"], focused: false, shows: note("3") },
    ]);
  });

  it("restores what it saved after tabs and Panes close", () => {
    const first = mount();
    first.open(note("1"));
    first.open(note("2"));
    first.open(note("3"), { shift: true });
    first.press("Split down");
    first.press("Close Note 1");
    first.key("close-active");
    const again = mount({ saved: first.saves.at(-1) });
    expect(panes(again.tree())).toStrictEqual(panes(first.tree()));
  });

  it("adds a launcher Pane with split right and split down, removes a Pane with its last tab, lets the other Pane fill its space, and shows the launcher once no Pane is left", () => {
    const { tree, open, press, key } = mount();
    open(note("1"));
    press("Split right");
    expect(panes(tree()).map((pane) => pane.shows)).toStrictEqual([note("1"), "launcher"]);
    press("Split down");
    expect(panes(tree()).map((pane) => pane.tabs)).toStrictEqual([
      ["Note 1"],
      ["New tab"],
      ["New tab"],
    ]);
    const directions = nodes(tree()).flatMap((node) => {
      const direction = styleOf(node)?.flexDirection;
      return keyed(node, "pane:").length > 1 && direction !== undefined ? [direction] : [];
    });
    expect(directions).toStrictEqual(["row", "column"]);
    press("Close New tab");
    expect(panes(tree()).map((pane) => pane.focused)).toStrictEqual([false, true]);
    key("close-active");
    expect(panes(tree())).toStrictEqual([
      { tabs: ["Note 1"], active: ["Note 1"], focused: true, shows: note("1") },
    ]);
    expect(styleOf(keyed(tree(), "pane:")[0])?.flex).toBe(1);
    press("Close pane");
    expect(panes(tree())).toStrictEqual([]);
    expect(launcherItems(tree())).toStrictEqual(["Notes", "Beta", "Opener"]);
    press("Beta");
    expect(panes(tree())).toStrictEqual([
      { tabs: ["Beta"], active: ["Beta"], focused: true, shows: beta },
    ]);
  });

  it("names a Space after its most recently focused document tab, adds one with +, and keeps one new Space when the last one closes", () => {
    const { tree, open, press } = mount();
    open(note("1"));
    open(inspect);
    expect(spaces(tree())).toStrictEqual(["[Note 1]"]);
    press("New Space");
    expect(spaces(tree())).toStrictEqual(["Note 1", "[New Space]"]);
    expect(panes(tree())).toStrictEqual(fresh);
    press("Close Space New Space");
    expect(spaces(tree())).toStrictEqual(["[Note 1]"]);
    press("Close Space Note 1");
    expect(spaces(tree())).toStrictEqual(["[New Space]"]);
    expect(panes(tree())).toStrictEqual(fresh);
  });

  it("saves each change, and a mount from the saved value shows the same Spaces, splits, tabs and titles, also when no title query answers", () => {
    const first = mount();
    first.open(note("1"));
    first.open(note("2"));
    first.open(note("3"), { shift: true });
    first.press("Split down");
    first.open(beta, { meta: true });
    first.instance.dispatch("space:s1");
    const before = first.tree();
    const again = mount({ saved: first.saves.at(-1) });
    expect(again.renders).toHaveLength(1);
    expect(spaces(again.tree())).toStrictEqual(spaces(before));
    expect(panes(again.tree())).toStrictEqual(panes(before));
    expect(views(again.tree())).toStrictEqual([note("2"), note("3")]);
    const offline = mount({ saved: first.saves.at(-1), answering: false });
    expect(offline.asked).toHaveLength(3);
    expect(panes(offline.tree()).flatMap((pane) => pane.tabs)).toStrictEqual([
      "Note 1",
      "Note 2",
      "New tab",
      "Note 3",
    ]);
  });

  it("keeps in its saved value the titles of open calls only", () => {
    const { open, press, saves } = mount();
    open(note("1"));
    open(note("2"));
    press("Close Note 1");
    const titles = Schema.decodeUnknownSync(
      Schema.Struct({ titles: Schema.Record(Schema.String, Schema.String) }),
    )(saves.at(-1)).titles;
    expect(Object.values(titles)).toStrictEqual(["Note 2"]);
  });

  it("starts fresh and saves nothing from a saved value it cannot read", () => {
    const first = mount();
    first.open(note("1"));
    const good = Schema.decodeUnknownSync(
      Schema.Struct({ spaces: Schema.Array(Schema.Record(Schema.String, Schema.Json)) }),
    )(first.saves.at(-1));
    const junk: ReadonlyArray<Schema.Json> = [
      42,
      null,
      '["acme/beta/view",{}]',
      { ...good, version: 2 },
      { version: 1, spaces: good.spaces, current: "s9", titles: {} },
      { version: 1, spaces: [], current: "s1", titles: {} },
      {
        version: 1,
        spaces: good.spaces.map((space) => ({ ...space, recent: [] })),
        current: "s1",
        titles: {},
      },
    ];
    expect(
      mount({ saved: { version: 1, spaces: good.spaces, current: "s1", titles: {} } }).tree(),
    ).not.toStrictEqual(mount().tree());
    for (const saved of junk) {
      const { tree, saves } = mount({ saved });
      expect(panes(tree())).toStrictEqual(fresh);
      expect(saves).toStrictEqual([]);
    }
  });

  it("keeps a tab whose view no plugin offers, says it is not available, and shows the view again once it is offered", () => {
    const { tree, open, update } = mount();
    open(note("1"));
    open(beta);
    update({ views: catalog.filter((view) => view.call.action !== "acme/beta/view") });
    expect(panes(tree())).toStrictEqual([
      {
        tabs: ["Note 1", "acme/beta/view"],
        active: ["acme/beta/view"],
        focused: true,
        shows: "View not available",
      },
    ]);
    expect(views(tree())).toStrictEqual([]);
    update({ views: catalog });
    expect(views(tree())).toStrictEqual([beta]);
  });

  it("shows only the focused Pane of the current Space below 600 wide, and switches tabs and Spaces through its tab list", () => {
    const { tree, open, press, instance } = mount();
    open(note("1"));
    open(note("2"), { shift: true });
    open(beta, { meta: true });
    instance.dispatch("space:s1");
    instance.resize({ width: 390, height: 800 });
    expect(keyed(tree(), "pane:")).toStrictEqual([]);
    expect(views(tree())).toStrictEqual([note("2")]);
    expect(texts(tree()).slice(0, 2)).toStrictEqual(["Note 2", "2"]);
    press("2 tabs");
    expect(views(tree())).toStrictEqual([]);
    press("Note 1");
    expect(views(tree())).toStrictEqual([note("1")]);
    press("2 tabs");
    press("Beta");
    expect(views(tree())).toStrictEqual([beta]);
    press("1 tab");
    press("New tab");
    expect(launcherItems(tree())).toStrictEqual(["Notes", "Beta", "Opener"]);
    open(note("5"));
    expect(views(tree())).toStrictEqual([note("5")]);
    instance.resize({ width: 1200, height: 800 });
    expect(panes(tree())).toHaveLength(1);
  });

  it("shows an empty launcher and subscribes to no view when there are no views", () => {
    const { tree } = mount({ props: { views: [] } });
    expect(launcherItems(tree())).toStrictEqual([]);
    expect(views(tree())).toStrictEqual([]);
  });

  it("renders nothing more once it is disposed", () => {
    const { instance, renders } = mount();
    instance.dispose();
    instance.dispatch("new-tab");
    instance.update({ views: catalog });
    expect(renders).toHaveLength(1);
  });

  it("throws on props that hold no list of views, each a title and a call", () => {
    expect(() => mount({ props: { views: "Alpha" } })).toThrow();
    expect(() =>
      mount({ props: { views: [{ title: "Notes", call: { action: "notes", input: {} } }] } }),
    ).toThrow();
  });
});
