import { afterEach, describe, expect, it, vi } from "vitest";
import type * as Schema from "effect/Schema";
import {
  barDrop,
  boxes,
  chipDrop,
  dragMarks,
  dropBoxes,
  dragOf,
  gestureProps,
  ghostColors,
  insertLines,
  mount,
  noMarks,
  note,
  paneDrop,
  panes,
  scrollViews,
  spaces,
  splitters,
  stripDrop,
  texts,
} from "../test/tabs.ts";

const tabsPane = (id: string, tabs: ReadonlyArray<string>) => ({
  type: "tabs",
  id,
  tabs,
  activeTabIndex: 0,
});

// A saved Space whose root is the given tree, tab tN showing Note N.
const savedNotes = (root: Schema.Json, tabs: ReadonlyArray<string>) => ({
  version: 1,
  spaces: [
    {
      id: "s1",
      root,
      tabs: Object.fromEntries(
        tabs.map((tab) => [tab, { _tag: "View", call: note(tab.slice(1)) }]),
      ),
      recent: tabs,
    },
  ],
  current: "s1",
  known: {},
});

// Note 1 on the left; Note 2 above Note 3 and Note 4 on the right.
const nested = () =>
  mount({
    saved: savedNotes(
      {
        type: "split",
        direction: "row",
        children: [
          tabsPane("p1", ["t1"]),
          {
            type: "split",
            direction: "column",
            children: [tabsPane("p2", ["t2"]), tabsPane("p3", ["t3", "t4"])],
          },
        ],
      },
      ["t1", "t2", "t3", "t4"],
    ),
  });

// One Pane holding Note 1 and Note 2, the focus on Note 2.
const notes12 = () => {
  const mounted = mount();
  mounted.open(note("1"));
  mounted.open(note("2"));
  return mounted;
};

// Note 1 and Note 2 in one Pane, Note 3 in a Pane to its right with the focus.
const threeNotes = () => {
  const mounted = notes12();
  mounted.open(note("3"), { shift: true });
  return mounted;
};

const pane = (tabs: ReadonlyArray<string>, active: string, focused: boolean) => ({
  tabs,
  active: [active],
  focused,
  shows: note(active.slice("Note ".length)),
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Tabs dragging on the desktop", () => {
  it("drags each tab and each Space chip with a ghost of its title, and hears drags on its root", () => {
    const { tree } = threeNotes();
    const tab = dragOf(tree(), "Note 2");
    expect(tab.kind).toBe("tab");
    expect(tab.ghost === undefined ? [] : texts(tab.ghost)).toStrictEqual(["Note 2"]);
    const space = dragOf(tree(), "Space Note 3");
    expect(space.kind).toBe("space");
    expect(space.ghost === undefined ? [] : texts(space.ghost)).toStrictEqual(["Note 3"]);
  });

  it("colors each drag ghost like the drop indicator, with the info color's foreground for its title", () => {
    const { tree } = threeNotes();
    const colors = { background: "$pico/layout.drop", text: "$info-foreground" };
    expect(ghostColors(dragOf(tree(), "Note 2").ghost)).toStrictEqual(colors);
    expect(ghostColors(dragOf(tree(), "Space Note 3").ghost)).toStrictEqual(colors);
  });

  it("splits a Pane when a tab drops on its right edge: the indicator covers that half while it hovers, and the tab lands alone in the new right Pane", () => {
    const { tree, drag, saves } = notes12();
    const before = saves.length;
    const moving = drag(dragOf(tree(), "Note 2"));
    moving.over(paneDrop(tree(), "Note 1"), { zone: "right" });
    expect(dragMarks(tree())).toStrictEqual({
      ...noMarks,
      zones: [{ tabs: ["Note 1", "Note 2"], zone: "right" }],
    });
    const layer = { position: "absolute", top: 4, left: 4, right: 4, bottom: 4, borderRadius: 8 };
    expect(dropBoxes(tree())).toStrictEqual([
      [
        { position: "absolute", top: 0, left: "50%", right: 0, bottom: 0, zIndex: 3 },
        { ...layer, backgroundColor: "$pico/layout.drop", opacity: 0.22 },
        { ...layer, borderWidth: 2, borderColor: "$pico/layout.drop" },
      ],
    ]);
    expect(saves).toHaveLength(before);
    moving.drop(paneDrop(tree(), "Note 1"), { zone: "right" });
    expect(panes(tree())).toStrictEqual([
      pane(["Note 1"], "Note 1", false),
      pane(["Note 2"], "Note 2", true),
    ]);
    expect(boxes(tree())).toStrictEqual([
      ["0%", "0%", "50%", "100%"],
      ["50%", "0%", "50%", "100%"],
    ]);
    expect(dragMarks(tree())).toStrictEqual(noMarks);
    expect(panes(mount({ saved: saves.at(-1) }).tree())).toStrictEqual(panes(tree()));
  });

  it.each([
    [
      "left",
      { right: "50%" },
      ["Note 2", "Note 1"],
      ["0%", "0%", "50%", "100%"],
      ["50%", "0%", "50%", "100%"],
    ],
    [
      "top",
      { bottom: "50%" },
      ["Note 2", "Note 1"],
      ["0%", "0%", "100%", "50%"],
      ["0%", "50%", "100%", "50%"],
    ],
    [
      "bottom",
      { top: "50%" },
      ["Note 1", "Note 2"],
      ["0%", "0%", "100%", "50%"],
      ["0%", "50%", "100%", "50%"],
    ],
  ] as const)(
    "splits a Pane on its %s edge, in a row for left and a column for top and bottom, with the dropped tab on that side, which the indicator covers",
    (zone, half, order, first, second) => {
      const { tree, drag } = notes12();
      const moving = drag(dragOf(tree(), "Note 2"));
      moving.over(paneDrop(tree(), "Note 1"), { zone });
      expect(dragMarks(tree()).zones).toStrictEqual([{ tabs: ["Note 1", "Note 2"], zone }]);
      expect(dropBoxes(tree())[0]?.[0]).toStrictEqual({
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        ...half,
        zIndex: 3,
      });
      moving.drop(paneDrop(tree(), "Note 1"), { zone });
      expect(panes(tree()).map((each) => each.tabs)).toStrictEqual(order.map((tab) => [tab]));
      expect(panes(tree()).find((each) => each.focused)?.tabs).toStrictEqual(["Note 2"]);
      expect(boxes(tree())).toStrictEqual([first, second]);
    },
  );

  it("splits beside another Pane, and the dragged tab's own Pane collapses when the tab was its only one", () => {
    const { tree, drag } = threeNotes();
    const moving = drag(dragOf(tree(), "Note 3"));
    moving.drop(paneDrop(tree(), "Note 1"), { zone: "bottom" });
    expect(panes(tree())).toStrictEqual([
      pane(["Note 1", "Note 2"], "Note 2", false),
      pane(["Note 3"], "Note 3", true),
    ]);
    expect(boxes(tree())).toStrictEqual([
      ["0%", "0%", "100%", "50%"],
      ["0%", "50%", "100%", "50%"],
    ]);
  });

  it("moves a tab dropped on another Pane's center into it as its last, active tab, with the indicator over that whole Pane, and collapses the Pane it left empty", () => {
    const { tree, drag } = threeNotes();
    const moving = drag(dragOf(tree(), "Note 3"));
    moving.over(paneDrop(tree(), "Note 1"), { zone: "center" });
    expect(dragMarks(tree())).toStrictEqual({
      ...noMarks,
      zones: [{ tabs: ["Note 1", "Note 2"], zone: "center" }],
    });
    expect(dropBoxes(tree())[0]?.[0]).toStrictEqual({
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      zIndex: 3,
    });
    moving.drop(paneDrop(tree(), "Note 1"), { zone: "center" });
    expect(panes(tree())).toStrictEqual([pane(["Note 1", "Note 2", "Note 3"], "Note 3", true)]);
    expect(boxes(tree())).toStrictEqual([["0%", "0%", "100%", "100%"]]);
  });

  it("moves a tab out of a Pane that keeps its other tabs", () => {
    const { tree, drag } = threeNotes();
    drag(dragOf(tree(), "Note 1")).drop(paneDrop(tree(), "Note 3"), { zone: "center" });
    expect(panes(tree())).toStrictEqual([
      pane(["Note 2"], "Note 2", false),
      pane(["Note 3", "Note 1"], "Note 1", true),
    ]);
  });

  it("inserts a tab dropped on another Pane's tab bar at the gap it hovers, with a 2 px line of pico/layout.drop in that gap and the bar tinted", () => {
    const { tree, drag } = threeNotes();
    const moving = drag(dragOf(tree(), "Note 3"));
    moving.over(barDrop(tree(), "Note 1"), { index: 1 });
    expect(dragMarks(tree())).toStrictEqual({
      ...noMarks,
      lines: ["before Note 2"],
      tinted: [["Note 1", "Note 2"]],
    });
    expect(insertLines(tree())).toStrictEqual([{ width: 2, color: "$pico/layout.drop" }]);
    moving.over(barDrop(tree(), "Note 1"), { index: 2 });
    expect(dragMarks(tree()).lines).toStrictEqual(["after Note 2"]);
    moving.drop(barDrop(tree(), "Note 1"), { index: 1 });
    expect(panes(tree())).toStrictEqual([pane(["Note 1", "Note 3", "Note 2"], "Note 3", true)]);
  });

  it("keeps each tab bar and the Space strip mounted and scrolled where they were while a drag hovers them, and brings the active tab and the current Space back into view once the drag ends", () => {
    const { tree, drag } = threeNotes();
    const keys = () => scrollViews(tree()).map((view) => view.key);
    const reveals = () => scrollViews(tree()).map((view) => view.reveal);
    const idle = keys();
    const shown = ["space:s1", "tab:t2", "tab:t3"];
    expect(reveals()).toStrictEqual(shown);
    const tab = drag(dragOf(tree(), "Note 3"));
    tab.over(barDrop(tree(), "Note 1"), { index: 1 });
    expect(keys()).toStrictEqual(idle);
    expect(reveals()).toStrictEqual([undefined, undefined, undefined]);
    tab.over(barDrop(tree(), "Note 1"), { index: 2 });
    expect(keys()).toStrictEqual(idle);
    tab.cancel();
    expect(reveals()).toStrictEqual(shown);
    const space = drag(dragOf(tree(), "Space Note 3"));
    space.over(stripDrop(tree()), { index: 0 });
    expect(keys()).toStrictEqual(idle);
    expect(reveals()).toStrictEqual([undefined, undefined, undefined]);
    space.drop(stripDrop(tree()), { index: 0 });
    expect(reveals()).toStrictEqual(shown);
  });

  it("reorders a tab within its own tab bar, counting the gap before the tab leaves, and shows the line but changes nothing at the gaps either side of it", () => {
    const { tree, drag, open, saves } = notes12();
    open(note("4"));
    drag(dragOf(tree(), "Note 1")).drop(barDrop(tree(), "Note 1"), { index: 2 });
    expect(panes(tree())[0]?.tabs).toStrictEqual(["Note 2", "Note 1", "Note 4"]);
    drag(dragOf(tree(), "Note 4")).drop(barDrop(tree(), "Note 4"), { index: 0 });
    expect(panes(tree())[0]?.tabs).toStrictEqual(["Note 4", "Note 2", "Note 1"]);
    expect(panes(tree())[0]?.active).toStrictEqual(["Note 4"]);
    const before = saves.length;
    for (const [index, line] of [
      [1, "before Note 2"],
      [2, "before Note 1"],
    ] as const) {
      const moving = drag(dragOf(tree(), "Note 2"));
      moving.over(barDrop(tree(), "Note 2"), { index });
      expect(dragMarks(tree())).toStrictEqual({
        ...noMarks,
        lines: [line],
        tinted: [["Note 4", "Note 2", "Note 1"]],
      });
      moving.drop(barDrop(tree(), "Note 2"), { index });
    }
    expect(panes(tree())[0]?.tabs).toStrictEqual(["Note 4", "Note 2", "Note 1"]);
    expect(saves).toHaveLength(before);
  });

  it("shows nothing and changes nothing for a drop on its own Pane's center, or on any edge of its own Pane when it is that Pane's only tab", () => {
    const { tree, drag, saves } = threeNotes();
    const before = { panes: panes(tree()), saves: saves.length };
    const cases = [
      ["Note 2", "Note 1", "center"],
      ["Note 3", "Note 3", "center"],
      ["Note 3", "Note 3", "left"],
      ["Note 3", "Note 3", "bottom"],
    ] as const;
    for (const [tab, target, zone] of cases) {
      const moving = drag(dragOf(tree(), tab));
      moving.over(paneDrop(tree(), target), { zone });
      expect(dragMarks(tree())).toStrictEqual(noMarks);
      moving.drop(paneDrop(tree(), target), { zone });
    }
    expect(panes(tree())).toStrictEqual(before.panes);
    expect(saves).toHaveLength(before.saves);
  });

  it("forgets a drag that is cancelled or leaves every target: the marks go and nothing changes", () => {
    const { tree, drag, saves } = threeNotes();
    const before = { panes: panes(tree()), saves: saves.length };
    const moving = drag(dragOf(tree(), "Note 3"));
    moving.over(paneDrop(tree(), "Note 1"), { zone: "left" });
    moving.over(null);
    expect(dragMarks(tree())).toStrictEqual(noMarks);
    moving.over(barDrop(tree(), "Note 1"), { index: 0 });
    moving.cancel();
    expect(dragMarks(tree())).toStrictEqual(noMarks);
    expect(panes(tree())).toStrictEqual(before.panes);
    expect(saves).toHaveLength(before.saves);
  });

  it("moves a tab dropped on another Space's chip into that Space's focused Pane as its last, active tab, and makes that Space current; its own Space's chip shows the outline but takes nothing", () => {
    vi.useFakeTimers();
    const { tree, drag, open, instance, saves } = notes12();
    open(note("3"), { meta: true });
    instance.dispatch("space:s1");
    expect(spaces(tree())).toStrictEqual(["[Note 2]", "Note 3"]);
    const own = drag(dragOf(tree(), "Note 1"));
    own.over(chipDrop(tree(), "Note 2"));
    const before = saves.length;
    vi.advanceTimersByTime(700);
    expect(saves).toHaveLength(before);
    expect(dragMarks(tree())).toStrictEqual({ ...noMarks, outlined: ["Space Note 2"] });
    own.drop(chipDrop(tree(), "Note 2"));
    expect(spaces(tree())).toStrictEqual(["[Note 2]", "Note 3"]);
    expect(panes(tree())).toStrictEqual([pane(["Note 1", "Note 2"], "Note 2", true)]);
    expect(saves).toHaveLength(before);
    const moving = drag(dragOf(tree(), "Note 2"));
    moving.over(chipDrop(tree(), "Note 3"));
    expect(dragMarks(tree())).toStrictEqual({ ...noMarks, outlined: ["Space Note 3"] });
    moving.drop(chipDrop(tree(), "Note 3"));
    expect(spaces(tree())).toStrictEqual(["Note 1", "[Note 2]"]);
    expect(panes(tree())).toStrictEqual([pane(["Note 3", "Note 2"], "Note 2", true)]);
    instance.dispatch("space:s1");
    expect(panes(tree())).toStrictEqual([pane(["Note 1"], "Note 1", true)]);
  });

  it("focuses the tab another Space already has for the dragged tab's call, and drops the dragged one", () => {
    const { tree, drag, open, instance } = notes12();
    open(note("2"), { meta: true });
    open(note("3"));
    instance.dispatch("space:s1");
    drag(dragOf(tree(), "Note 2")).drop(chipDrop(tree(), "Note 3"));
    expect(spaces(tree())).toStrictEqual(["Note 1", "[Note 2]"]);
    expect(panes(tree())).toStrictEqual([pane(["Note 2", "Note 3"], "Note 2", true)]);
    instance.dispatch("space:s1");
    expect(panes(tree())).toStrictEqual([pane(["Note 1"], "Note 1", true)]);
  });

  it("switches to the Space whose chip a dragged tab hovers for 600 ms, not when it leaves sooner, and drops the tab into a Pane there; the Space it left shows the launcher once empty, also once reloaded", () => {
    vi.useFakeTimers();
    const { tree, drag, open, instance, saves } = mount();
    open(note("1"));
    open(note("3"), { meta: true });
    instance.dispatch("space:s1");
    const moving = drag(dragOf(tree(), "Note 1"));
    moving.over(chipDrop(tree(), "Note 3"));
    vi.advanceTimersByTime(300);
    moving.over(null);
    vi.advanceTimersByTime(1000);
    expect(spaces(tree())).toStrictEqual(["[Note 1]", "Note 3"]);
    moving.over(chipDrop(tree(), "Note 3"));
    vi.advanceTimersByTime(550);
    expect(spaces(tree())).toStrictEqual(["[Note 1]", "Note 3"]);
    vi.advanceTimersByTime(100);
    expect(spaces(tree())).toStrictEqual(["Note 1", "[Note 3]"]);
    moving.over(paneDrop(tree(), "Note 3"), { zone: "right" });
    expect(dragMarks(tree()).zones).toStrictEqual([{ tabs: ["Note 3"], zone: "right" }]);
    moving.drop(paneDrop(tree(), "Note 3"), { zone: "right" });
    expect(panes(tree())).toStrictEqual([
      pane(["Note 3"], "Note 3", false),
      pane(["Note 1"], "Note 1", true),
    ]);
    const reloaded = mount({ saved: saves.at(-1) });
    expect(panes(reloaded.tree())).toStrictEqual([
      pane(["Note 3"], "Note 3", false),
      pane(["Note 1"], "Note 1", true),
    ]);
    reloaded.instance.dispatch("space:s1");
    expect(panes(reloaded.tree())).toStrictEqual([]);
    instance.dispatch("space:s1");
    expect(panes(tree())).toStrictEqual([]);
  });

  it("returns to the Space a drag started in when the drag is cancelled after its hover switched Spaces, and saves the layout it had before the drag", () => {
    vi.useFakeTimers();
    const { tree, drag, open, instance, saves } = notes12();
    open(note("3"), { meta: true });
    open(note("4"), { meta: true });
    instance.dispatch("space:s1");
    const before = saves.at(-1);
    const moving = drag(dragOf(tree(), "Note 2"));
    moving.over(chipDrop(tree(), "Note 3"));
    vi.advanceTimersByTime(650);
    expect(spaces(tree())).toStrictEqual(["Note 2", "[Note 3]", "Note 4"]);
    moving.over(chipDrop(tree(), "Note 4"));
    vi.advanceTimersByTime(650);
    expect(spaces(tree())).toStrictEqual(["Note 2", "Note 3", "[Note 4]"]);
    moving.cancel();
    expect(spaces(tree())).toStrictEqual(["[Note 2]", "Note 3", "Note 4"]);
    expect(panes(tree())).toStrictEqual([pane(["Note 1", "Note 2"], "Note 2", true)]);
    expect(saves.at(-1)).toStrictEqual(before);
    expect(spaces(mount({ saved: saves.at(-1) }).tree())).toStrictEqual([
      "[Note 2]",
      "Note 3",
      "Note 4",
    ]);
  });

  it("returns to a tab's own Space when the tab is dropped on that Space's chip after its hover switched away, moves nothing, and saves the layout it had before the drag", () => {
    vi.useFakeTimers();
    const { tree, drag, open, instance, saves } = notes12();
    drag(dragOf(tree(), "Note 1")).drop(paneDrop(tree(), "Note 1"), { zone: "right" });
    open(note("3"), { meta: true });
    instance.dispatch("space:s1");
    const start = [pane(["Note 2"], "Note 2", false), pane(["Note 1"], "Note 1", true)];
    expect(panes(tree())).toStrictEqual(start);
    const before = saves.at(-1);
    const moving = drag(dragOf(tree(), "Note 2"));
    moving.over(chipDrop(tree(), "Note 3"));
    vi.advanceTimersByTime(750);
    expect(spaces(tree())).toStrictEqual(["Note 1", "[Note 3]"]);
    moving.over(chipDrop(tree(), "Note 1"));
    vi.advanceTimersByTime(300);
    moving.drop(chipDrop(tree(), "Note 1"));
    expect(spaces(tree())).toStrictEqual(["[Note 1]", "Note 3"]);
    expect(panes(tree())).toStrictEqual(start);
    expect(saves.at(-1)).toStrictEqual(before);
    const reloaded = mount({ saved: saves.at(-1) });
    expect(spaces(reloaded.tree())).toStrictEqual(["[Note 1]", "Note 3"]);
    expect(panes(reloaded.tree())).toStrictEqual(start);
  });

  it("moves a tab dropped on another Space's chip into that Space's focused Pane, not its first", () => {
    const { tree, drag, open, instance } = notes12();
    open(note("3"), { meta: true });
    open(note("4"), { shift: true });
    instance.dispatch("space:s1");
    drag(dragOf(tree(), "Note 2")).drop(chipDrop(tree(), "Note 4"));
    expect(panes(tree()).map((each) => each.tabs)).toStrictEqual([
      ["Note 3"],
      ["Note 4", "Note 2"],
    ]);
  });

  it("inserts a tab from another Space at the gap of a tab bar there, once its chip switched to it", () => {
    vi.useFakeTimers();
    const { tree, drag, open, instance } = notes12();
    open(note("3"), { meta: true });
    open(note("4"));
    instance.dispatch("space:s1");
    const moving = drag(dragOf(tree(), "Note 2"));
    moving.over(chipDrop(tree(), "Note 4"));
    vi.advanceTimersByTime(600);
    moving.over(barDrop(tree(), "Note 3"), { index: 1 });
    expect(dragMarks(tree()).lines).toStrictEqual(["before Note 4"]);
    moving.drop(barDrop(tree(), "Note 3"), { index: 1 });
    expect(panes(tree())).toStrictEqual([pane(["Note 3", "Note 2", "Note 4"], "Note 2", true)]);
  });

  it("reorders Spaces by dragging a chip along the strip, with a 2 px line of pico/layout.drop at the gap it hovers, its own included, keeps the current Space, keeps the order once reloaded, and changes nothing when dropped at a gap either side of itself", () => {
    const { tree, drag, open, instance, saves } = mount();
    open(note("1"));
    open(note("3"), { meta: true });
    instance.dispatch("space:s1");
    const unmoved = saves.length;
    for (const index of [1, 2]) {
      const own = drag(dragOf(tree(), "Space Note 3"));
      own.over(stripDrop(tree()), { index });
      own.drop(stripDrop(tree()), { index });
    }
    expect(spaces(tree())).toStrictEqual(["[Note 1]", "Note 3"]);
    expect(saves).toHaveLength(unmoved);
    const moving = drag(dragOf(tree(), "Space Note 3"));
    moving.over(stripDrop(tree()), { index: 2 });
    expect(dragMarks(tree())).toStrictEqual({ ...noMarks, lines: ["after Space Note 3"] });
    expect(insertLines(tree())).toStrictEqual([{ width: 2, color: "$pico/layout.drop" }]);
    moving.over(stripDrop(tree()), { index: 0 });
    expect(dragMarks(tree())).toStrictEqual({ ...noMarks, lines: ["before Space Note 1"] });
    moving.drop(stripDrop(tree()), { index: 0 });
    expect(spaces(tree())).toStrictEqual(["Note 3", "[Note 1]"]);
    expect(spaces(mount({ saved: saves.at(-1) }).tree())).toStrictEqual(["Note 3", "[Note 1]"]);
    drag(dragOf(tree(), "Space Note 3")).drop(stripDrop(tree()), { index: 2 });
    expect(spaces(tree())).toStrictEqual(["[Note 1]", "Note 3"]);
    open(note("4"), { meta: true });
    expect(spaces(tree())).toStrictEqual(["Note 1", "[Note 4]", "Note 3"]);
    drag(dragOf(tree(), "Space Note 1")).drop(stripDrop(tree()), { index: 2 });
    expect(spaces(tree())).toStrictEqual(["[Note 4]", "Note 1", "Note 3"]);
  });

  it("drags the splitter between two Panes by px of the Device, shows its line while it drags, saves on release only, and keeps each side at 20% or more", () => {
    const { tree, open, instance, saves } = mount();
    instance.resize({ width: 1000, height: 637 });
    open(note("1"));
    open(note("3"), { shift: true });
    const [splitter] = splitters(tree());
    expect(splitter).toStrictEqual({
      resize: { event: splitter?.resize?.event, axis: "x" },
      at: ["50%", "0%", 6, "100%"],
      cursor: "col-resize",
      shown: 0,
      hover: 0.6,
    });
    const event = splitter?.resize?.event ?? "";
    const before = saves.length;
    instance.dispatch(event, { delta: 120, end: false });
    expect(boxes(tree()).map((box) => box[2])).toStrictEqual(["62%", "38%"]);
    expect(splitters(tree())[0]?.shown).toBe(0.6);
    expect(saves).toHaveLength(before);
    instance.dispatch(event, { delta: 120, end: true });
    expect(saves).toHaveLength(before + 1);
    expect(splitters(tree())[0]?.shown).toBe(0);
    expect(boxes(mount({ saved: saves.at(-1) }).tree()).map((box) => box[2])).toStrictEqual([
      "62%",
      "38%",
    ]);
    instance.dispatch(event, { delta: 900, end: true });
    expect(boxes(tree()).map((box) => box[2])).toStrictEqual(["80%", "20%"]);
    instance.dispatch(event, { delta: -900, end: false });
    expect(boxes(tree()).map((box) => box[2])).toStrictEqual(["20%", "80%"]);
    instance.dispatch(event, { delta: 0, end: true });
    expect(boxes(tree()).map((box) => box[2])).toStrictEqual(["80%", "20%"]);
  });

  it("drops a splitter's drag once its split is gone, and shows the layout as it now is", () => {
    const { tree, instance, press } = threeNotes();
    instance.resize({ width: 1000, height: 637 });
    const event = splitters(tree())[0]?.resize?.event ?? "";
    instance.dispatch(event, { delta: 120, end: false });
    press("Close Note 3");
    expect(panes(tree()).map((each) => each.tabs)).toStrictEqual([["Note 1", "Note 2"]]);
    instance.dispatch(event, { delta: 0, end: true });
    expect(splitters(tree())).toStrictEqual([]);
    press("Split right");
    expect(boxes(tree()).map((box) => box[2])).toStrictEqual(["50%", "50%"]);
  });

  it("drags the splitter of a column split by px of the Device's height below the Space strip", () => {
    const { tree, open, press, instance } = mount();
    instance.resize({ width: 1000, height: 637 });
    open(note("1"));
    press("Split down");
    const [splitter] = splitters(tree());
    expect(splitter?.resize?.axis).toBe("y");
    expect(splitter?.cursor).toBe("row-resize");
    expect(splitter?.at).toStrictEqual(["0%", "50%", "100%", 6]);
    instance.dispatch(splitter?.resize?.event ?? "", { delta: 60, end: true });
    expect(boxes(tree()).map((box) => box[3])).toStrictEqual(["60%", "40%"]);
  });

  it("declares drags, drops and splitters on the desktop only, none below 600 wide", () => {
    const { tree, instance } = threeNotes();
    expect(new Set(gestureProps(tree()))).toStrictEqual(
      new Set(["onDrag", "drag", "drop", "resize"]),
    );
    instance.resize({ width: 400, height: 800 });
    expect(gestureProps(tree())).toStrictEqual([]);
  });

  describe("in nested splits", () => {
    it("moves a Pane's only tab into a Pane whose place shifts when the first Pane collapses", () => {
      const { tree, drag } = nested();
      drag(dragOf(tree(), "Note 1")).drop(paneDrop(tree(), "Note 3"), { zone: "center" });
      expect(panes(tree()).map((each) => each.tabs)).toStrictEqual([
        ["Note 2"],
        ["Note 3", "Note 4", "Note 1"],
      ]);
      expect(boxes(tree())).toStrictEqual([
        ["0%", "0%", "100%", "50%"],
        ["0%", "50%", "100%", "50%"],
      ]);
    });

    it("splits a Pane beside which a Pane's only tab was, once that Pane collapses", () => {
      const { tree, drag } = nested();
      drag(dragOf(tree(), "Note 2")).drop(paneDrop(tree(), "Note 1"), { zone: "right" });
      expect(panes(tree()).map((each) => each.tabs)).toStrictEqual([
        ["Note 1"],
        ["Note 2"],
        ["Note 3", "Note 4"],
      ]);
      expect(boxes(tree())).toStrictEqual([
        ["0%", "0%", "25%", "100%"],
        ["25%", "0%", "25%", "100%"],
        ["50%", "0%", "50%", "100%"],
      ]);
    });

    it("splits off a tab of a fuller Pane into a Pane of its own on another Pane's edge, keeping the Pane it left", () => {
      const { tree, drag } = nested();
      drag(dragOf(tree(), "Note 4")).drop(paneDrop(tree(), "Note 2"), { zone: "left" });
      expect(panes(tree()).map((each) => each.tabs)).toStrictEqual([
        ["Note 1"],
        ["Note 4"],
        ["Note 2"],
        ["Note 3"],
      ]);
      expect(boxes(tree())).toStrictEqual([
        ["0%", "0%", "50%", "100%"],
        ["50%", "0%", "25%", "50%"],
        ["75%", "0%", "25%", "50%"],
        ["50%", "50%", "50%", "50%"],
      ]);
    });

    it("drags a nested splitter by px of its own split", () => {
      const { tree, instance } = nested();
      instance.resize({ width: 1000, height: 637 });
      const inner = splitters(tree()).find((each) => each.resize?.axis === "y");
      instance.dispatch(inner?.resize?.event ?? "", { delta: -60, end: true });
      expect(boxes(tree()).map((box) => box[3])).toStrictEqual(["100%", "40%", "60%"]);
    });
  });
});
