import { describe, expect, it } from "vitest";
import * as Schema from "effect/Schema";
import {
  note,
  beta,
  inspect,
  catalog,
  switcher,
  views,
  panes,
  spaces,
  boxes,
  keyed,
  styleOf,
  plain,
  mount,
  fresh,
  pane,
  savedTree,
  splitOf,
  splitters,
  two,
} from "../test/tabs.ts";

const three = [...two, pane("p3", "t3")];

describe("Tabs", () => {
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
    const known = Schema.decodeUnknownSync(
      Schema.Struct({
        known: Schema.Record(Schema.String, Schema.Struct({ title: Schema.String })),
      }),
    )(saves.at(-1)).known;
    expect(Object.values(known).map((each) => each.title)).toStrictEqual(["Note 2"]);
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
      { version: 1, spaces: good.spaces, current: "s9", known: {} },
      { version: 1, spaces: [], current: "s1", known: {} },
      {
        version: 1,
        spaces: good.spaces.map((space) => ({ ...space, recent: [] })),
        current: "s1",
        known: {},
      },
    ];
    expect(
      mount({ saved: { version: 1, spaces: good.spaces, current: "s1", known: {} } }).tree(),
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

  it("starts fresh from a saved Pane whose active tab index is not one of its tabs", () => {
    const both = { ...pane("p1", "t1"), tabs: ["t1", "t2"] };
    expect(
      panes(mount({ saved: savedTree({ ...both, activeTabIndex: 1 }, ["t1", "t2"]) }).tree()),
    ).toStrictEqual([
      { tabs: ["New tab", "New tab"], active: ["New tab"], focused: true, shows: "launcher" },
    ]);
    const junk = [99, 2, -1].map((activeTabIndex) =>
      savedTree({ ...both, activeTabIndex }, ["t1", "t2"]),
    );
    junk.push(
      savedTree(splitOf([pane("p1", "t1"), { ...pane("p2", "t2"), activeTabIndex: 1 }]), [
        "t1",
        "t2",
      ]),
    );
    for (const each of junk) expect(panes(mount({ saved: each }).tree())).toStrictEqual(fresh);
  });

  it("leaves a saved split with a side under 20% as it was when its splitter's drag is cancelled, and clamps it once the splitter moves", () => {
    const { tree, instance, saves } = mount({
      saved: savedTree(splitOf(three, { splitPercentages: [98, 1, 1] }), ["t1", "t2", "t3"]),
    });
    instance.resize({ width: 1000, height: 637 });
    const event = splitters(tree())[0]?.resize?.event ?? "";
    const widths = () => boxes(tree()).map((box) => box[2]);
    const before = saves.length;
    instance.dispatch(event, { delta: 0, end: false });
    expect(widths()).toStrictEqual(["98%", "1%", "1%"]);
    instance.dispatch(event, { delta: 0, end: true });
    expect(widths()).toStrictEqual(["98%", "1%", "1%"]);
    expect(saves).toHaveLength(before);
    instance.dispatch(event, { delta: 1, end: true });
    expect(widths()).toStrictEqual(["79%", "20%", "1%"]);
    expect(saves).toHaveLength(before + 1);
  });

  it("closes and splits the Panes of a saved split with uneven percentages without throwing, and every Pane keeps a box inside the screen and clips what it draws to that box", () => {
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
    expect(keyed(tree(), "pane:").map((pane) => styleOf(pane)?.overflow)).toStrictEqual([
      "hidden",
      "hidden",
      "hidden",
    ]);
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

  it("takes the catalog's current title for a restored tab whose view has no label query, and saves it, before it first draws", () => {
    const first = mount();
    first.open(beta);
    const renamed = catalog.map((view) =>
      view.call.action === beta.action ? { ...view, title: "Beta Two" } : view,
    );
    const again = mount({ saved: first.saves.at(-1), props: { views: renamed } });
    expect(again.renders).toHaveLength(1);
    expect(panes(again.tree())[0]?.tabs).toStrictEqual(["Beta Two"]);
    expect(again.saves).toHaveLength(1);
  });

  it("keeps a tool view out of the Space name, the ⌃Tab list and the choice of Pane for a plain open once no plugin offers it, also after a relaunch", () => {
    const { tree, open, key, update, saves } = mount();
    open(note("1"));
    open(inspect, { shift: true });
    const withoutTools = { views: catalog.filter((view) => view.call.action !== inspect.action) };
    update(withoutTools);
    expect(spaces(tree())).toStrictEqual(["[Note 1]"]);
    key("cycle-next");
    expect(switcher(tree())).toStrictEqual(["[Note 1]"]);
    key("cycle-cancel");
    const again = mount({ saved: saves.at(-1), props: withoutTools });
    expect(spaces(again.tree())).toStrictEqual(["[Note 1]"]);
    open(note("2"));
    expect(panes(tree()).map((each) => each.tabs)).toStrictEqual([
      ["Note 1", "Note 2"],
      ["Inspector"],
    ]);
  });
});
