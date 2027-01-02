// @vitest-environment happy-dom
import { describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { keepInPlace, turning } from "@usepico/conversation-ui/testing";

// A scroller with a column of rows: a message with a control that turns its page, and two rows after it.
const page = () => {
  const wrapper = document.createElement("section");
  const scroller = document.createElement("div");
  const column = document.createElement("div");
  const list = document.createElement("ol");
  const row = (text: string) => {
    const item = document.createElement("li");
    item.dataset["seqs"] = text;
    item.textContent = text;
    return item;
  };
  const first = row("1");
  const user = document.createElement("div");
  user.setAttribute("aria-label", "User");
  user.textContent = "B";
  user.dataset["testid"] = "conversation-ui/user-bubble";
  const next = document.createElement("button");
  next.dataset["turns"] = "1";
  next.dataset["turnsText"] = "";
  next.dataset["keepsPlace"] = "";
  first.append(user, next);
  const reply = row("2");
  list.append(first, reply, row("3"));
  column.append(list);
  scroller.append(column);
  wrapper.append(scroller);
  document.body.append(wrapper);
  return { wrapper, scroller, column, list, first, reply, next };
};

const animate = () => {
  const started: Array<Element> = [];
  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    value(this: Element) {
      started.push(this);
      return { finished: new Promise(() => {}) };
    },
  });
  return started;
};

const motion = (reduced: boolean) =>
  vi.stubGlobal("matchMedia", () => ({
    matches: reduced,
    addEventListener() {},
    removeEventListener() {},
  }));

describe("the page that turns", () => {
  it.effect(
    "copies the rows after a pressed control, and slides the copies away once the rows change, as the new rows slide in",
    () =>
      Effect.gen(function* () {
        motion(false);
        const started = animate();
        const world = page();
        yield* turning(world.scroller);
        world.next.dispatchEvent(new Event("click", { bubbles: true }));
        world.reply.replaceWith(Object.assign(document.createElement("li"), { textContent: "2b" }));
        yield* Effect.repeat(Effect.yieldNow, { times: 5 });
        const ghosts = [...world.column.children].filter(
          (each) => each.getAttribute("aria-hidden") === "true",
        );
        expect(ghosts.length).toBeGreaterThan(0);
        expect(ghosts.every((each) => (each as HTMLElement).inert)).toBe(true);
        expect(world.column.querySelectorAll('[aria-hidden="true"] [data-testid]')).toHaveLength(0);
        expect(started.length).toBeGreaterThanOrEqual(ghosts.length * 2);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the text of the message where it is when the control does not turn the text, and draws the copies as blocks, not list items",
    () =>
      Effect.gen(function* () {
        motion(false);
        const started = animate();
        const world = page();
        delete world.next.dataset["turnsText"];
        yield* turning(world.scroller);
        world.next.dispatchEvent(new Event("click", { bubbles: true }));
        world.reply.replaceWith(Object.assign(document.createElement("li"), { textContent: "2b" }));
        yield* Effect.repeat(Effect.yieldNow, { times: 5 });
        const bubble = world.first.querySelector('[aria-label="User"]');
        expect(started.length).toBeGreaterThan(0);
        expect(started.includes(bubble as Element)).toBe(false);
        const ghosts = [...world.column.children].filter(
          (each) => each.getAttribute("aria-hidden") === "true",
        ) as Array<HTMLElement>;
        expect(ghosts.length).toBeGreaterThan(0);
        expect(ghosts.every((each) => each.style.display === "block")).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect("copies and slides nothing with reduced motion", () =>
    Effect.gen(function* () {
      motion(true);
      const started = animate();
      const world = page();
      yield* turning(world.scroller);
      world.next.dispatchEvent(new Event("click", { bubbles: true }));
      world.reply.replaceWith(Object.assign(document.createElement("li"), { textContent: "2b" }));
      yield* Effect.repeat(Effect.yieldNow, { times: 5 });
      expect(world.column.querySelectorAll('[aria-hidden="true"]')).toHaveLength(0);
      expect(started).toHaveLength(0);
    }).pipe(Effect.scoped),
  );
});

describe("the element that a press holds in place", () => {
  it.effect(
    "is the control itself, the row of the control, or the row that holds the open edit",
    () =>
      Effect.gen(function* () {
        const world = page();
        const steps: Array<Element | null> = [];
        const holding = yield* Effect.forkChild(
          Effect.scoped(
            keepInPlace(world.scroller, {
              step: (held) => void steps.push(held),
              place: () => {},
              correct: () => {},
              caret: () => {},
            }),
          ),
        );
        yield* Effect.yieldNow;
        yield* Effect.addFinalizer(() => Fiber.interrupt(holding));
        const press = (control: Element) =>
          control.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        press(world.next);
        world.next.dataset["keepsPlace"] = "row";
        press(world.next);
        const slot = document.createElement("div");
        slot.dataset["slot"] = "";
        world.reply.append(slot);
        world.next.dataset["keepsPlace"] = "slot";
        press(world.next);
        expect(steps).toStrictEqual([world.next, world.first, world.reply]);
      }).pipe(Effect.scoped),
  );
});
