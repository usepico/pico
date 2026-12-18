// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import type * as Schema from "effect/Schema";
import { drag } from "@usepico/renderer/drag";
import {
  bar,
  box,
  click,
  drags,
  escape,
  forcedCursor,
  ghost,
  ghostAt,
  hold,
  laidOut,
  layout,
  mounted,
  moves,
  over,
  pane,
  pointer,
  release,
  settled,
  splitter,
  tab,
} from "../test/dragging.tsx";
import { rgba } from "../test/daemon.tsx";
import { button, forgetHeard, heard, plain, recorders, recording } from "../test/recording.tsx";

laidOut();
afterEach(() => {
  forgetHeard();
  vi.useRealTimers();
});

it("presses a source that moved 3 px, and starts no drag", async () => {
  const { screen, a1 } = await mounted();
  await hold(a1, [53, 75]);
  await release(53, 75);
  click(a1);
  await vi.waitFor(() => expect(heard()).toHaveLength(1));
  expect(heard()).toEqual([["press:tab:a1", plain]]);
  screen.unmount();
});

it("starts a drag once the pointer passes 5 px, and only once", async () => {
  const { screen, a1 } = await mounted();
  await hold(a1, [54, 75]);
  expect(drags()).toEqual([]);
  await moves([60, 75], [62, 75]);
  await settled(1);
  expect(drags()[0]).toEqual(["drag", { type: "start", drag: "tab:a1", kind: "tab" }]);
  expect(drags().filter(([, value]) => JSON.stringify(value).includes('"start"'))).toHaveLength(1);
  await escape();
  screen.unmount();
});

// dnd-kit reports the pointer where the press began until the first move after the drag starts, so
// a drag of tab:a1 starts over bar:A at index 0.
it("tells the onDrag above the source each zone of a pane it crosses once, and drops on the last", async () => {
  const { screen, a1 } = await mounted();
  await hold(a1, [60, 75], [330, 200], [335, 200], [450, 200], [455, 205], [570, 200]);
  await release(570, 200);
  click(a1);
  await settled(6);
  expect(heard()).toEqual([
    ["drag", { type: "start", drag: "tab:a1", kind: "tab" }],
    over("bar:A", { index: 0 }),
    over("pane:B", { zone: "left" }),
    over("pane:B", { zone: "center" }),
    over("pane:B", { zone: "right" }),
    ["drag", { type: "drop", drag: "tab:a1", drop: "pane:B", zone: "right" }],
  ]);
  screen.unmount();
});

const overs = (drop: string) =>
  drags()
    .map(([, value]) => value)
    .filter((value) => JSON.stringify(value).includes(`"drop":"${drop}"`));

it("tells the top and bottom zones of a pane", async () => {
  const { screen, a1 } = await mounted();
  await hold(a1, [60, 75], [450, 120], [450, 280]);
  await release(450, 280);
  await settled(5);
  expect(overs("pane:B")).toEqual([
    { type: "over", drag: "tab:a1", drop: "pane:B", zone: "top" },
    { type: "over", drag: "tab:a1", drop: "pane:B", zone: "bottom" },
    { type: "drop", drag: "tab:a1", drop: "pane:B", zone: "bottom" },
  ]);
  screen.unmount();
});

it("tells the index in a list as the pointer passes the middle of each child, and drops there", async () => {
  const { screen, a1 } = await mounted();
  await hold(a1, [60, 75], [310, 75], [345, 75], [360, 75], [460, 75], [560, 75]);
  await release(560, 75);
  await settled(7);
  expect(
    overs("bar:B").map((value) => [
      Reflect.get(Object(value), "type"),
      Reflect.get(Object(value), "index"),
    ]),
  ).toEqual([
    ["over", 0],
    ["over", 1],
    ["over", 2],
    ["over", 3],
    ["drop", 3],
  ]);
  screen.unmount();
});

it("passes over a target that does not take the source's kind", async () => {
  const { screen } = await mounted();
  const s1 = await button(screen.container, "S1");
  await hold(s1, [60, 15], [400, 75], [160, 15]);
  await release(160, 15);
  await settled(5);
  expect(heard()).toEqual([
    ["drag", { type: "start", drag: "S1", kind: "space" }],
    ["drag", { type: "over", drag: "S1", drop: "strip", index: 0 }],
    ["drag", { type: "over", drag: "S1", drop: null }],
    ["drag", { type: "over", drag: "S1", drop: "strip", index: 2 }],
    ["drag", { type: "drop", drag: "S1", drop: "strip", index: 2 }],
  ]);
  screen.unmount();
});

it("cancels a drag released over no target that takes it", async () => {
  const { screen, a1 } = await mounted();
  await hold(a1, [60, 75], [650, 400]);
  await release(650, 400);
  await settled(4);
  expect(heard().slice(2)).toEqual([
    ["drag", { type: "over", drag: "tab:a1", drop: null }],
    ["drag", { type: "cancel", drag: "tab:a1" }],
  ]);
  screen.unmount();
});

it("draws the source's ghost 12 px right of and 10 px below the pointer until the drop, and none for a splitter after it", async () => {
  const { screen, a1 } = await mounted();
  await hold(a1, [60, 75], [400, 200]);
  const shown = ghost();
  expect(shown?.textContent).toBe("ghost tab:a1");
  if (shown === undefined) return;
  expect(ghostAt(shown)).toEqual([412, 210]);
  await moves([420, 230]);
  expect(ghostAt(shown)).toEqual([432, 240]);
  await release(420, 230);
  expect(ghost()).toBeUndefined();
  await hold(splitter(screen.container, 600, 100), [609, 200], [650, 200]);
  expect(ghost()).toBeUndefined();
  await release(650, 200);
  screen.unmount();
});

// dnd-kit swallows clicks until 50 ms after a drag ends, on a timer that runs on the clock this
// moves.
const timed = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
const waited = (millis: number) => vi.advanceTimersByTime(millis);

it("cancels on Escape and removes the ghost, and a click 300 ms after it presses", async () => {
  const { screen, a1 } = await mounted();
  timed();
  await hold(a1, [60, 75], [400, 200]);
  expect(ghost()).toBeDefined();
  await escape();
  expect(ghost()).toBeUndefined();
  await release(400, 200);
  waited(300);
  click(a1);
  await settled(5);
  expect(
    heard().map(([event, value]) =>
      event === "drag" ? Reflect.get(Object(value), "type") : event,
    ),
  ).toEqual(["start", "over", "over", "cancel", "press:tab:a1"]);
  screen.unmount();
});

it("drops a source back where it was without pressing it, and presses it on a click 300 ms later", async () => {
  const { screen, a1 } = await mounted();
  timed();
  await hold(a1, [60, 75], [90, 75], [50, 75]);
  await release(50, 75);
  click(a1);
  await settled(5);
  waited(300);
  click(a1);
  await settled(6);
  expect(heard()).toEqual([
    ["drag", { type: "start", drag: "tab:a1", kind: "tab" }],
    over("bar:A", { index: 0 }),
    over("bar:A", { index: 1 }),
    over("bar:A", { index: 0 }),
    ["drag", { type: "drop", drag: "tab:a1", drop: "bar:A", index: 0 }],
    ["press:tab:a1", plain],
  ]);
  screen.unmount();
});

it("tells a splitter how far it moved since the drag began, forces the resize cursor meanwhile, and ends it", async () => {
  const { screen } = await mounted();
  await hold(splitter(screen.container, 600, 100), [609, 200], [650, 200], [650, 260], [723, 210]);
  await settled(2);
  expect(forcedCursor()).toContain("cursor: col-resize !important");
  await release(723, 210);
  await settled(3);
  expect(heard()).toEqual([
    ["split", { delta: 47, end: false }],
    ["split", { delta: 120, end: false }],
    ["split", { delta: 120, end: true }],
  ]);
  expect(forcedCursor()).not.toContain("resize");
  screen.unmount();
});

it("forces the row-resize cursor for a splitter on y, and ends a splitter's drag on Escape where it began", async () => {
  const { screen } = await mounted();
  await hold(splitter(screen.container, 0, 320), [150, 330], [150, 400]);
  await settled(1);
  expect(forcedCursor()).toContain("cursor: row-resize !important");
  await escape();
  await settled(2);
  expect(heard()).toEqual([
    ["split y", { delta: 77, end: false }],
    ["split y", { delta: 0, end: true }],
  ]);
  expect(forcedCursor()).not.toContain("resize");
  await release(150, 400);
  screen.unmount();
});

it("keeps a drag going when its source leaves the tree, and drops it under the source's id", async () => {
  const { screen, redraw, a1 } = await mounted();
  await hold(a1, [60, 75]);
  await settled(2);
  redraw(layout({ barA: [] }));
  await vi.waitFor(() =>
    expect(screen.container.querySelector('[aria-label="tab:a1"]')).toBeNull(),
  );
  await moves([450, 200]);
  await release(450, 200);
  await settled(4);
  expect(heard().slice(2)).toEqual([
    over("pane:B", { zone: "center" }),
    ["drag", { type: "drop", drag: "tab:a1", drop: "pane:B", zone: "center" }],
  ]);
  screen.unmount();
});

it("drags nothing for a source with no onDrag above it, and presses it", async () => {
  const { screen, a1 } = await mounted({ t: "View", c: [bar("bar:A", 0, [tab("tab:a1", 0)])] });
  await hold(a1, [60, 75], [200, 75]);
  await release(200, 75);
  click(a1);
  await settled(1);
  expect(heard()).toEqual([["press:tab:a1", plain]]);
  expect(ghost()).toBeUndefined();
  screen.unmount();
});

it("leaves drag, drop and resize inert when the shell gives no drag, and presses", async () => {
  const { screen } = await recording(layout());
  const a1 = await button(screen.container, "tab:a1");
  await hold(a1, [60, 75], [450, 200]);
  await release(450, 200);
  await hold(splitter(screen.container, 600, 100), [650, 200]);
  await release(650, 200);
  click(a1);
  await settled(1);
  expect(heard()).toEqual([["press:tab:a1", plain]]);
  expect(forcedCursor()).not.toContain("resize");
  screen.unmount();
});

it("tells the innermost target that takes the kind, the index along y of a list on y, and nothing outside the scroll view around a target", async () => {
  const cell = (top: number) => ({ t: "View", p: { style: box(0, top, 100, 30) } });
  const { screen, a1 } = await mounted({
    t: "View",
    p: { onDrag: { event: "drag" } },
    c: [
      bar("bar:A", 0, [tab("tab:a1", 0)]),
      {
        ...pane("pane:B", 300),
        c: [
          {
            t: "View",
            p: {
              drop: { id: "inner", accepts: ["tab"], mode: "plain" },
              style: box(100, 50, 100, 100),
            },
          },
        ],
      },
      {
        t: "View",
        p: {
          drop: { id: "column", accepts: ["tab"], mode: "list", axis: "y" },
          style: box(700, 100, 100, 90),
        },
        c: [cell(0), cell(30), cell(60)],
      },
      {
        t: "ScrollView",
        p: { horizontal: true, style: box(300, 0, 100, 30) },
        c: [
          {
            t: "View",
            p: {
              drop: { id: "wide", accepts: ["tab"], mode: "plain" },
              style: { width: 300, height: 30 },
            },
          },
        ],
      },
    ],
  });
  await hold(a1, [60, 75], [450, 200], [330, 200], [750, 140], [750, 180], [350, 15], [450, 15]);
  await release(450, 15);
  await settled(9);
  expect(heard().slice(2)).toEqual([
    over("inner"),
    over("pane:B", { zone: "left" }),
    over("column", { index: 1 }),
    over("column", { index: 3 }),
    over("wide"),
    over(null),
    ["drag", { type: "cancel", drag: "tab:a1" }],
  ]);
  screen.unmount();
});

it("forces the resize cursor from the press on a splitter, and drops it when the press ends or Escape cancels it without a drag", async () => {
  const { screen } = await mounted();
  const element = splitter(screen.container, 600, 100);
  await hold(element);
  expect(forcedCursor()).toContain("cursor: col-resize !important");
  await release(603, 200);
  expect(forcedCursor()).not.toContain("resize");
  await hold(element);
  await escape();
  expect(forcedCursor()).not.toContain("resize");
  await release(603, 200);
  expect(heard()).toEqual([]);
  screen.unmount();
});

it("lets another Device press 300 ms after a Device goes away in the middle of a drag that is then let go", async () => {
  const { screen, device, show, root } = await recorders(drag);
  const other = device("other", {
    t: "Pressable",
    p: { onPress: { event: "press" }, label: "other" },
    c: ["other"],
  });
  show(root, device("dragged", layout()), other);
  const a1 = await button(screen.container, "tab:a1");
  const press = await button(screen.container, "other");
  timed();
  await hold(a1, [60, 75], [400, 200]);
  expect(ghost()).toBeDefined();
  show(root, other);
  await vi.waitFor(() =>
    expect(screen.container.querySelector('[aria-label="tab:a1"]')).toBeNull(),
  );
  await release(400, 200);
  waited(300);
  click(press);
  await vi.waitFor(() => expect(heard().at(-1)).toEqual(["other press", plain]));
  expect(ghost()).toBeUndefined();
  screen.unmount();
});

it("gives a Device inside another none of the outer Device's onDrag", async () => {
  const { daemon, screen, device, show, root } = await recorders(drag);
  const inner = "acme/app/inner";
  show(
    root,
    device("outer", {
      t: "View",
      p: { onDrag: { event: "drag" } },
      c: [{ t: "Subscribe", p: { action: inner, input: {} } }],
    }),
  );
  await vi.waitFor(() => expect(daemon.open(inner)).toHaveLength(1));
  show(inner, device("inner", { t: "View", c: [bar("bar:A", 0, [tab("tab:a1", 0)])] }));
  const a1 = await button(screen.container, "tab:a1");
  await hold(a1, [60, 75], [200, 75]);
  await release(200, 75);
  click(a1);
  await settled(1);
  expect(heard()).toEqual([["inner press:tab:a1", plain]]);
  screen.unmount();
});

it("drops the forced resize cursor when its Device goes away while the splitter is pressed", async () => {
  const { screen } = await mounted();
  await hold(splitter(screen.container, 600, 100));
  expect(forcedCursor()).toContain("cursor: col-resize !important");
  screen.unmount();
  expect(forcedCursor()).not.toContain("resize");
  pointer("pointerup", 603, 200);
});

it("drops the forced resize cursor when the pressed splitter leaves the tree before a drag starts", async () => {
  const { screen, redraw } = await mounted();
  await hold(splitter(screen.container, 600, 100));
  expect(forcedCursor()).toContain("cursor: col-resize !important");
  const whole = layout();
  redraw({ ...whole, c: whole.c.filter((child) => child.k !== "splitter") });
  await vi.waitFor(() => expect(() => splitter(screen.container, 600, 100)).toThrow());
  await moves([650, 200]);
  await release(650, 200);
  expect(forcedCursor()).not.toContain("resize");
  expect(heard()).toEqual([]);
  screen.unmount();
});

it("neither forces a cursor nor drags for a pointer that is not the primary one", async () => {
  const { screen, a1 } = await mounted();
  const element = splitter(screen.container, 600, 100);
  pointer("pointerdown", 603, 200, element, 2);
  pointer("pointermove", 650, 200, document, 2);
  expect(forcedCursor()).not.toContain("resize");
  pointer("pointerup", 650, 200, document, 2);
  click(a1);
  await settled(1);
  expect(heard()).toEqual([["press:tab:a1", plain]]);
  screen.unmount();
});

it("drags nothing from a disabled Pressable", async () => {
  const disabled = tab("tab:a1", 0);
  const { screen, a1 } = await mounted(
    layout({ barA: [{ ...disabled, p: { ...disabled.p, disabled: true } }] }),
  );
  await hold(a1, [60, 75], [450, 200]);
  await release(450, 200);
  click(await button(screen.container, "S1"));
  await settled(1);
  expect(heard()).toEqual([["press:S1", plain]]);
  expect(ghost()).toBeUndefined();
  screen.unmount();
});

it("draws the ghost in the Theme around its source, also once the source leaves the tree", async () => {
  const red = { colors: { primary: "#ff0000" } };
  const themed = (barA: ReadonlyArray<Schema.Json>) => {
    const tree = layout({ barA });
    return { ...tree, c: [{ t: "Theme", p: { light: red, dark: red }, c: tree.c }] };
  };
  const a1 = tab("tab:a1", 0);
  const painted = {
    ...a1,
    p: {
      ...a1.p,
      drag: {
        ...a1.p.drag,
        ghost: { t: "Text", p: { style: { backgroundColor: "$primary" } }, c: ["ghost tab:a1"] },
      },
    },
  };
  const { screen, redraw, a1: source } = await mounted(themed([painted]));
  await hold(source, [60, 75], [400, 200]);
  redraw(themed([]));
  await vi.waitFor(() => expect(screen.container.textContent).not.toContain("tab:a1"));
  await moves([420, 230]);
  expect(ghost()?.querySelector("div")?.style.backgroundColor).toBe(rgba("#ff0000"));
  await release(420, 230);
  screen.unmount();
});

it("drops the forced resize cursor when a pressed splitter that also drags stops resizing before a drag starts", async () => {
  const both = (resizes: boolean) => {
    const whole = layout();
    return {
      ...whole,
      c: whole.c.map((child) =>
        child.k === "splitter"
          ? {
              ...child,
              p: {
                style: child.p.style,
                ...(resizes ? { resize: { event: "split", axis: "x" } } : {}),
                drag: { id: "splitter", kind: "tab" },
              },
              c: [{ t: "Text", c: [resizes ? "resizes" : "drags"] }],
            }
          : child,
      ),
    };
  };
  const { screen, redraw } = await mounted(both(true));
  await hold(splitter(screen.container, 600, 100));
  expect(forcedCursor()).toContain("cursor: col-resize !important");
  redraw(both(false));
  await vi.waitFor(() => expect(screen.container.textContent).toContain("drags"));
  await release(600, 100);
  expect(forcedCursor()).not.toContain("resize");
  screen.unmount();
});

it("tells the index in a reversed list from its start, the end it draws its first child at", async () => {
  const reversed = {
    ...bar("bar:B", 300, [tab("tab:b1", 200), tab("tab:b2", 100), tab("tab:b3", 0)]),
  };
  const whole = layout();
  const tree = {
    ...whole,
    c: whole.c.map((child) =>
      child.k === "bar:B"
        ? {
            ...reversed,
            p: { ...reversed.p, style: { ...reversed.p.style, flexDirection: "row-reverse" } },
          }
        : child,
    ),
  };
  const { screen, a1 } = await mounted(tree);
  await hold(a1, [60, 75], [590, 75], [540, 75], [440, 75], [340, 75]);
  await release(340, 75);
  await settled(7);
  expect(
    overs("bar:B").map((value) => [
      Reflect.get(Object(value), "type"),
      Reflect.get(Object(value), "index"),
    ]),
  ).toEqual([
    ["over", 0],
    ["over", 1],
    ["over", 2],
    ["over", 3],
    ["drop", 3],
  ]);
  screen.unmount();
});
