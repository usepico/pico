import { describe, expect, it } from "vitest";
import * as Schema from "effect/Schema";
import type { Call } from "@usepico/ui-api";
import {
  note,
  beta,
  inspect,
  catalog,
  slot,
  childrenOf,
  nodes,
  texts,
  subscribes,
  views,
  keyed,
  styleOf,
  labels,
  launcherItems,
  panes,
  spaces,
  switcher,
  boxes,
  paneKeys,
  bindingsOf,
  plain,
  mount,
  fresh,
  pane,
  savedTree,
  splitOf,
  two,
} from "../test/tabs.ts";

const three = [...two, pane("p3", "t3")];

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
    expect(boxes(tree())).toStrictEqual([
      ["0%", "0%", "50%", "100%"],
      ["50%", "0%", "50%", "100%"],
    ]);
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

  it("opens each agent open in its props as a plain open, once per id", () => {
    const { tree, update, press } = mount();
    const a = { id: "a", call: note("9") };
    update({ views: catalog, opens: [a] });
    expect(panes(tree())[0]?.tabs).toStrictEqual(["Note 9"]);
    press("Close pane");
    update({ views: catalog, opens: [a] });
    expect(panes(tree())).toStrictEqual([]);
    update({ views: catalog, opens: [a, { id: "b", call: note("9") }] });
    expect(panes(tree())[0]?.tabs).toStrictEqual(["Note 9"]);
  });

  it("opens every agent open its props list that it has not opened, in order, when several arrive in one update", () => {
    const { tree, update } = mount();
    update({ views: catalog, opens: [{ id: "a", call: note("1") }] });
    update({
      views: catalog,
      opens: [
        { id: "a", call: note("1") },
        { id: "b", call: note("2") },
        { id: "c", call: note("3") },
      ],
    });
    expect(panes(tree())).toStrictEqual([
      {
        tabs: ["Note 1", "Note 2", "Note 3"],
        active: ["Note 3"],
        focused: true,
        shows: note("3"),
      },
    ]);
  });

  it("opens the opens its props hold when it mounts", () => {
    const { tree } = mount({
      props: {
        views: catalog,
        opens: [
          { id: "a", call: note("4") },
          { id: "b", call: note("5") },
        ],
      },
    });
    expect(panes(tree())).toStrictEqual([
      { tabs: ["Note 4", "Note 5"], active: ["Note 5"], focused: true, shows: note("5") },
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
    const { tree, open, asked, answerWith } = mount();
    open(note("7"));
    expect(panes(tree())[0]?.tabs).toStrictEqual(["Note 7"]);
    answerWith("nothing");
    open(note("8"));
    expect(asked).toStrictEqual([
      { id: expect.any(String), call: { action: "acme/notes/title", input: { id: "8" } } },
    ]);
    expect(panes(tree())[0]?.tabs).toStrictEqual(["Note 7", "Notes"]);
    open(beta);
    open(note("8"));
    expect(asked).toHaveLength(1);
  });

  it("asks a label query that failed again at the next change, and not before", () => {
    const { tree, open, press, titleCalls, answerWith } = mount({ answering: false });
    answerWith("failures");
    open(note("7"));
    const title7 = { action: "acme/notes/title", input: { id: "7" } };
    expect(titleCalls).toStrictEqual([title7]);
    expect(panes(tree())[0]?.tabs).toStrictEqual(["Notes"]);
    open(beta);
    expect(titleCalls).toStrictEqual([title7, title7]);
    answerWith("titles");
    press("Notes");
    expect(titleCalls).toStrictEqual([title7, title7, title7]);
    expect(panes(tree())[0]?.tabs).toStrictEqual(["Note 7", "Beta"]);
    press("Beta");
    expect(titleCalls).toHaveLength(3);
  });

  it("asks each label query once while it waits and once more per press or props after it failed, however many other label queries answer", () => {
    const { tree, open, press, asked, instance, titleCalls, update } = mount({ answering: false });
    for (const id of ["1", "2", "3", "4"]) open(note(id));
    expect(titleCalls.map((call) => call.input)).toStrictEqual([
      { id: "1" },
      { id: "2" },
      { id: "3" },
      { id: "4" },
    ]);
    const answerOddFailures = () => {
      for (let round = 0; round < 10 && asked.length > 0; round += 1)
        for (const { id, call } of asked.splice(0)) {
          const n = Number(call.input["id"]);
          instance.result(
            id,
            n % 2 === 1
              ? { _tag: "Failure", error: { code: "disconnected", message: "not connected" } }
              : { _tag: "Success", output: `Note ${n}` },
          );
        }
    };
    answerOddFailures();
    expect(titleCalls).toHaveLength(4);
    expect(panes(tree())[0]?.tabs).toStrictEqual(["Notes", "Note 2", "Notes", "Note 4"]);
    press("Note 2");
    expect(titleCalls.slice(4).map((call) => call.input)).toStrictEqual([{ id: "1" }, { id: "3" }]);
    press("Note 4");
    expect(titleCalls).toHaveLength(6);
    answerOddFailures();
    update({ views: catalog });
    expect(titleCalls.slice(6).map((call) => call.input)).toStrictEqual([{ id: "1" }, { id: "3" }]);
  });

  it("lists the current Space's tabs but tool views on ⌃Tab, most recent first, moves on each Tab, switches on releasing ⌃, and stays on Escape", () => {
    const { tree, open, key } = mount();
    open(inspect);
    open(note("1"), { shift: true });
    open(note("2"));
    open(note("3"));
    key("cycle-next");
    key("cycle-next");
    expect(switcher(tree())).toStrictEqual(["Note 3", "Note 2", "[Note 1]"]);
    key("cycle-commit");
    expect(switcher(tree())).toBeUndefined();
    expect(panes(tree())[1]).toStrictEqual({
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
    expect(panes(tree())[1]?.active).toStrictEqual(["Note 1"]);
  });

  it("starts the ⌃Tab list on the most recent tab when the focused tab is a tool view it leaves out", () => {
    const { tree, open, key } = mount();
    open(note("1"));
    open(note("2"));
    open(inspect, { shift: true });
    key("cycle-next");
    expect(switcher(tree())).toStrictEqual(["[Note 2]", "Note 1"]);
    key("cycle-commit");
    expect(panes(tree()).map((pane) => pane.focused)).toStrictEqual([true, false]);
    open(inspect);
    const single = mount();
    single.open(note("1"));
    single.open(inspect, { shift: true });
    single.key("cycle-next");
    expect(switcher(single.tree())).toStrictEqual(["[Note 1]"]);
    const alone = mount();
    alone.key("cycle-next");
    expect(switcher(alone.tree())).toBeUndefined();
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
    const overlay = nodes(tree()).find(
      (node) =>
        styleOf(node)?.position === "absolute" &&
        nodes(node).some((inner) => inner.k === "switcher"),
    );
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
    expect(boxes(tree())).toStrictEqual([
      ["0%", "0%", "50%", "50%"],
      ["0%", "50%", "50%", "50%"],
      ["50%", "0%", "50%", "100%"],
    ]);
    press("Close New tab");
    expect(panes(tree()).map((pane) => pane.focused)).toStrictEqual([false, true]);
    key("close-active");
    expect(panes(tree())).toStrictEqual([
      { tabs: ["Note 1"], active: ["Note 1"], focused: true, shows: note("1") },
    ]);
    expect(boxes(tree())).toStrictEqual([["0%", "0%", "100%", "100%"]]);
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

  it("starts fresh from a saved split tree that is not two or more Panes, each its own, whose percentages of at least 1 add up to 100", () => {
    expect(panes(mount({ saved: savedTree(splitOf(two), ["t1", "t2"]) }).tree())).toHaveLength(2);
    const junk = [
      savedTree(splitOf([]), []),
      savedTree(splitOf([pane("p1", "t1")]), ["t1"]),
      savedTree(splitOf(two, { splitPercentages: [100] }), ["t1", "t2"]),
      savedTree(splitOf(two, { splitPercentages: [100, 0] }), ["t1", "t2"]),
      savedTree(splitOf([pane("p1", "t1"), pane("p1", "t2")]), ["t1", "t2"]),
      savedTree(splitOf(three, { splitPercentages: [1.5e308, 1.5e308, 1.5e308] }), [
        "t1",
        "t2",
        "t3",
      ]),
      savedTree(splitOf(three, { splitPercentages: [5e307, 5e307, 5e307] }), ["t1", "t2", "t3"]),
      savedTree(splitOf(two, { splitPercentages: [60, 60] }), ["t1", "t2"]),
      savedTree(splitOf(two, { splitPercentages: [99.5, 0.5] }), ["t1", "t2"]),
    ];
    for (const each of junk) expect(panes(mount({ saved: each }).tree())).toStrictEqual(fresh);
  });

  it("closes and splits the Panes of a saved split with uneven percentages without throwing, and every Pane keeps a box inside the screen", () => {
    const { tree, instance } = mount({
      saved: savedTree(splitOf(three, { splitPercentages: [98, 1, 1] }), ["t1", "t2", "t3"]),
    });
    const inside = () => {
      for (const box of boxes(tree()))
        for (const value of box) {
          const share = Number.parseFloat(String(value));
          expect(share).toBeGreaterThanOrEqual(0);
          expect(share).toBeLessThanOrEqual(100);
        }
    };
    expect(boxes(tree()).map((box) => box[2])).toStrictEqual(["98%", "1%", "1%"]);
    instance.dispatch("close-pane:t1", plain);
    expect(boxes(tree()).map((box) => box[2])).toStrictEqual(["50%", "50%"]);
    for (const event of ["split-down:t2", "split-right:t3", "close-pane:t2", "close-pane:t3"]) {
      instance.dispatch(event, plain);
      inside();
    }
    expect(panes(tree())).toHaveLength(2);
    const huge = mount({
      saved: savedTree(splitOf(three, { splitPercentages: [1.5e308, 1.5e308, 1.5e308] }), [
        "t1",
        "t2",
        "t3",
      ]),
    });
    for (const event of ["close-pane:t2", "split-down:t3", "close-pane:t1"])
      expect(() => huge.instance.dispatch(event, plain)).not.toThrow();
  });

  it("keeps each Pane's key and parent when one of its tabs closes, when it splits, and when another Pane closes", () => {
    const { tree, open, press, key } = mount();
    const parents = () =>
      nodes(tree()).filter((node) =>
        childrenOf(node).some((child) => typeof child !== "string" && child.k?.startsWith("pane:")),
      );
    open(note("1"));
    open(note("2"));
    const [first] = paneKeys(tree());
    press("Close Note 1");
    expect(paneKeys(tree())).toStrictEqual([first]);
    open(note("3"), { shift: true });
    press("Split down");
    expect(paneKeys(tree())).toHaveLength(3);
    expect(paneKeys(tree())[0]).toBe(first);
    expect(parents()).toHaveLength(1);
    key("close-active");
    key("close-active");
    expect(paneKeys(tree())).toStrictEqual([first]);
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

  it("shows one Space with one Pane whose launcher lists no view, and subscribes to the slots only, when there are no views", () => {
    const { tree } = mount({ props: { views: [] } });
    expect(spaces(tree())).toStrictEqual(["[New Space]"]);
    expect(panes(tree())).toStrictEqual(fresh);
    expect(texts(tree())).toContain("Open a view");
    expect(launcherItems(tree())).toStrictEqual([]);
    expect(subscribes(tree())).toStrictEqual([
      slot("pico/layout/strip-end"),
      slot("pico/layout/launcher"),
    ]);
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
