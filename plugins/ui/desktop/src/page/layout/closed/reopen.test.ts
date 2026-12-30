// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";
import {
  deviceStore,
  entriesIn,
  hello,
  pick,
  settled,
  show,
  shownIn,
  stored,
} from "../../../../test/spaces.ts";
import {
  chipOf,
  disabledIn,
  middleClick,
  open,
  rightClick,
  tabOf,
  tabs,
} from "../../../../test/closed.ts";

const noticeIn = (container: HTMLElement) => {
  const notice = container.querySelector<HTMLElement>(".pico-notice");
  return notice === null || notice.hidden ? null : notice.textContent;
};

const names = ["Ada", "Bob", "Cy", "Di"];

describe("closing tabs and Spaces", () => {
  it.effect(
    "reopens closed tabs newest first at the place they had, from a tab's menu, and a move is no close",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        for (const name of names) yield* open(window, name);
        yield* settled(() => tabs(window.container)[0]?.length === 4);
        expect(tabs(window.container)).toStrictEqual([names.map((name) => `Hello ${name}`)]);

        middleClick(tabOf(window.container, "Bob"));
        tabOf(window.container, "Cy").querySelector<HTMLElement>(".dv-default-tab-action")?.click();
        yield* settled(() => tabs(window.container)[0]?.length === 2);
        expect(tabs(window.container)).toStrictEqual([["Hello Ada", "Hello Di"]]);

        rightClick(tabOf(window.container, "Ada"));
        expect(entriesIn(window.container).slice(0, 4)).toStrictEqual([
          "Close",
          "Close others",
          "Split right",
          "Reopen closed tab",
        ]);
        pick(window.container, "Reopen closed tab");
        yield* settled(() => tabs(window.container)[0]?.length === 3);
        expect(tabs(window.container)).toStrictEqual([["Hello Ada", "Hello Cy", "Hello Di"]]);
        rightClick(tabOf(window.container, "Ada"));
        pick(window.container, "Reopen closed tab");
        yield* settled(() => tabs(window.container)[0]?.length === 4);
        expect(tabs(window.container)).toStrictEqual([names.map((name) => `Hello ${name}`)]);

        rightClick(tabOf(window.container, "Di"));
        expect(disabledIn(window.container)).toStrictEqual(["Split right", "Reopen closed tab"]);
        pick(window.container, "New Space");
        yield* settled(() => shownIn(window.container).spaces.length === 2);
        rightClick(tabOf(window.container, "Di"));
        expect(disabledIn(window.container)).toStrictEqual([
          "Close others",
          "Split right",
          "Reopen closed tab",
        ]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("keeps a disabled entry in the menu, which neither runs nor closes the menu", () =>
    Effect.gen(function* () {
      const window = yield* show;
      yield* open(window, "Ada");
      yield* settled(() => tabs(window.container)[0]?.[0] === "Hello Ada");
      rightClick(tabOf(window.container, "Ada"));
      const menu = window.container.querySelector<HTMLElement>('[role="menu"]');
      expect(menu?.matches(":popover-open")).toBe(true);
      for (const label of ["Close others", "Reopen closed tab"]) pick(window.container, label);
      expect(menu?.matches(":popover-open")).toBe(true);
      expect(tabs(window.container)).toStrictEqual([["Hello Ada"]]);
      pick(window.container, "Close");
      yield* settled(() => tabs(window.container)[0]?.length === 0);
      expect(menu?.matches(":popover-open")).toBe(false);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "closes the others of a Panel one by one, and the tabs of a Panel closed by its button, then reopens them into the Panel in use when theirs is gone, focusing a tab that shows the same",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        for (const name of names) yield* open(window, name);
        yield* settled(() => tabs(window.container)[0]?.length === 4);
        rightClick(tabOf(window.container, "Cy"));
        pick(window.container, "Close others");
        yield* settled(() => tabs(window.container)[0]?.length === 1);
        expect(tabs(window.container)).toStrictEqual([["Hello Cy"]]);
        for (const _ of [0, 1, 2]) {
          rightClick(tabOf(window.container, "Cy"));
          pick(window.container, "Reopen closed tab");
        }
        yield* settled(() => tabs(window.container)[0]?.length === 4);
        expect(tabs(window.container)).toStrictEqual([names.map((name) => `Hello ${name}`)]);

        yield* Queue.offer(window.requests, {
          feature: hello,
          props: { name: "Eve" },
          where: "beside",
          caller: null,
        });
        yield* settled(() => tabs(window.container).length === 2);
        tabOf(window.container, "Eve")
          .closest(".dv-groupview")
          ?.querySelector<HTMLElement>('[aria-label="Close Panel"]')
          ?.click();
        yield* settled(() => tabs(window.container).length === 1);
        rightClick(tabOf(window.container, "Cy"));
        pick(window.container, "Reopen closed tab");
        yield* settled(() => tabs(window.container)[0]?.length === 5);
        expect(tabs(window.container)[0]).toContain("Hello Eve");
        rightClick(tabOf(window.container, "Cy"));
        expect(disabledIn(window.container)).toStrictEqual(["Split right", "Reopen closed tab"]);

        middleClick(tabOf(window.container, "Eve"));
        yield* open(window, "Eve");
        yield* settled(() => tabs(window.container)[0]?.length === 5);
        middleClick(tabOf(window.container, "Eve"));
        yield* settled(() => tabs(window.container)[0]?.length === 4);
        yield* open(window, "Eve");
        yield* settled(() => tabs(window.container)[0]?.length === 5);
        const selected = () =>
          [...window.container.querySelectorAll<HTMLElement>(".dv-tab")]
            .filter((tab) => tab.getAttribute("aria-selected") === "true")
            .map(
              (tab) =>
                window.container.querySelector(`.pico-tab[data-tab="${tab.dataset["tabPanelId"]}"]`)
                  ?.textContent,
            );
        tabOf(window.container, "Cy").dispatchEvent(
          new MouseEvent("pointerdown", { bubbles: true }),
        );
        yield* settled(() => selected()[0] === "Hello Cy");
        expect(selected()).toStrictEqual(["Hello Cy"]);
        rightClick(tabOf(window.container, "Cy"));
        pick(window.container, "Reopen closed tab");
        yield* settled(() => selected()[0] === "Hello Eve");
        expect(selected()).toStrictEqual(["Hello Eve"]);
        expect(tabs(window.container)[0]).toHaveLength(5);
        expect(tabs(window.container)[0]?.filter((name) => name === "Hello Eve")).toHaveLength(1);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("closing a Space", () => {
  it.effect(
    "does nothing with one Space left, and otherwise names the Space in a notice that reopens it with its Panels, tabs and name at its place",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        yield* open(window, "Ada");
        yield* settled(() => tabs(window.container)[0]?.length === 1);
        middleClick(chipOf(window.container, "Space 1"));
        expect(shownIn(window.container).spaces).toStrictEqual(["Space 1 *"]);
        expect(noticeIn(window.container)).toBeNull();

        yield* open(window, "Bob", "space");
        yield* settled(() => shownIn(window.container).spaces.length === 2);
        yield* Queue.offer(window.requests, {
          feature: hello,
          props: { name: "Cy" },
          where: "beside",
          caller: null,
        });
        yield* open(window, "Di");
        yield* settled(() => tabs(window.container).flat().length === 3);
        const before = tabs(window.container);
        yield* open(window, "Eve", "space");
        yield* settled(() => shownIn(window.container).spaces.length === 3);
        chipOf(window.container, "Space 1").querySelector<HTMLElement>("button")?.click();
        yield* settled(() => shownIn(window.container).spaces[0]?.endsWith("*") === true);
        middleClick(chipOf(window.container, "Space 2"));
        expect(shownIn(window.container).spaces).toStrictEqual(["Space 1 *", "Space 3"]);
        expect(noticeIn(window.container)).toBe("Closed Space 2Reopen");
        expect(window.container.querySelector(".pico-notice button")?.textContent).toBe("Reopen");

        window.container.querySelector<HTMLElement>(".pico-notice button")?.click();
        yield* settled(() => shownIn(window.container).spaces.length === 3);
        expect(shownIn(window.container).spaces).toStrictEqual(["Space 1", "Space 2 *", "Space 3"]);
        expect(tabs(window.container)).toStrictEqual(before);
        expect(noticeIn(window.container)).toBeNull();
        yield* stored((json) => json.indexOf("Space 2") < json.indexOf("Space 3"));
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "reopens the Space the notice names also after a tab was closed, is replaced by the next closed Space, goes when the Space is reopened another way, and waits while hovered or focused",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        for (const name of ["Ada", "Bob", "Cy"]) yield* open(window, name, "space");
        yield* settled(() => shownIn(window.container).spaces.length === 4);
        middleClick(chipOf(window.container, "Space 2"));
        yield* open(window, "Di");
        yield* settled(() => tabs(window.container).flat().length >= 1);
        middleClick(tabOf(window.container, "Di"));
        expect(noticeIn(window.container)).toBe("Closed Space 2Reopen");
        const notice = window.container.querySelector<HTMLElement>(".pico-notice");
        window.container.querySelector<HTMLElement>(".pico-notice button")?.click();
        yield* settled(() => shownIn(window.container).spaces.includes("Space 2 *"));
        expect(tabs(window.container)).toStrictEqual([["Hello Ada"]]);

        middleClick(chipOf(window.container, "Space 3"));
        expect(noticeIn(window.container)).toBe("Closed Space 3Reopen");
        middleClick(chipOf(window.container, "Space 4"));
        expect(noticeIn(window.container)).toBe("Closed Space 4Reopen");
        yield* TestClock.adjust("6900 millis");
        expect(noticeIn(window.container)).toBe("Closed Space 4Reopen");
        yield* TestClock.adjust("200 millis");
        expect(noticeIn(window.container)).toBeNull();

        middleClick(chipOf(window.container, "Space 2"));
        yield* TestClock.adjust("5 seconds");
        notice?.dispatchEvent(new MouseEvent("pointerenter"));
        yield* TestClock.adjust("60 seconds");
        expect(noticeIn(window.container)).toBe("Closed Space 2Reopen");
        notice?.dispatchEvent(new MouseEvent("pointerleave"));
        yield* TestClock.adjust("1900 millis");
        expect(noticeIn(window.container)).toBe("Closed Space 2Reopen");
        yield* TestClock.adjust("200 millis");
        expect(noticeIn(window.container)).toBeNull();

        yield* open(window, "Eve", "space");
        yield* settled(() => shownIn(window.container).spaces.length === 2);
        middleClick(chipOf(window.container, "Space 1"));
        expect(noticeIn(window.container)).toBe("Closed Space 1Reopen");
        yield* settled(() => tabs(window.container).flat().length >= 1);
        rightClick(tabOf(window.container, "Eve"));
        expect(entriesIn(window.container)[3]).toBe("Reopen closed Space");
        pick(window.container, "Reopen closed Space");
        yield* settled(() => shownIn(window.container).spaces.includes("Space 1 *"));
        expect(noticeIn(window.container)).toBeNull();
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("a notice and the x icons", () => {
  it.effect("stays for a second closed Space while the pointer or the focus holds it", () =>
    Effect.gen(function* () {
      const window = yield* show;
      for (const name of ["Ada", "Bob", "Cy", "Di"]) yield* open(window, name, "space");
      yield* settled(() => shownIn(window.container).spaces.length === 5);
      const notice = window.container.querySelector<HTMLElement>(".pico-notice");
      middleClick(chipOf(window.container, "Space 2"));
      notice?.dispatchEvent(new Event("focusin", { bubbles: true }));
      middleClick(chipOf(window.container, "Space 3"));
      yield* TestClock.adjust("60 seconds");
      expect(noticeIn(window.container)).toBe("Closed Space 3Reopen");
      notice?.dispatchEvent(new Event("focusout", { bubbles: true }));
      yield* TestClock.adjust("6900 millis");
      expect(noticeIn(window.container)).toBe("Closed Space 3Reopen");
      yield* TestClock.adjust("200 millis");
      expect(noticeIn(window.container)).toBeNull();

      middleClick(chipOf(window.container, "Space 4"));
      notice?.dispatchEvent(new MouseEvent("pointerenter"));
      middleClick(chipOf(window.container, "Space 5"));
      yield* TestClock.adjust("60 seconds");
      expect(noticeIn(window.container)).toBe("Closed Space 5Reopen");
      notice?.dispatchEvent(new MouseEvent("pointerleave"));
      yield* TestClock.adjust("7100 millis");
      expect(noticeIn(window.container)).toBeNull();
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("close a tab or a Space by a middle click on the x of either", () =>
    Effect.gen(function* () {
      const window = yield* show;
      yield* open(window, "Ada");
      yield* open(window, "Bob", "space");
      yield* settled(() => shownIn(window.container).spaces.length === 2);
      yield* open(window, "Cy");
      yield* settled(() => tabs(window.container).flat().length === 2);
      const icon = tabOf(window.container, "Cy").querySelector("svg");
      if (icon === null) throw new Error("the tab has no x icon");
      middleClick(icon);
      yield* settled(() => tabs(window.container).flat().length === 1);
      const x = chipOf(window.container, "Space 1").querySelector(".pico-space-close svg");
      if (x === null) throw new Error("the chip has no x icon");
      middleClick(x);
      expect(shownIn(window.container).spaces).toStrictEqual(["Space 2 *"]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "closes a tab from a row of dockview's list of tabs that do not fit by the row's own x",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        yield* open(window, "Ada");
        yield* open(window, "Bob");
        yield* settled(() => tabs(window.container).flat().length === 2);
        const id = tabOf(window.container, "Bob").dataset["tabPanelId"] ?? "";
        const list = document.createElement("div");
        list.className = "dv-tabs-overflow-container";
        list.innerHTML = `<div class="dv-tab"><div class="dv-default-tab" data-tab-id="${id}"><div class="dv-default-tab-content">Hello Bob</div><div class="dv-default-tab-action"></div></div></div>`;
        window.container.append(list);
        let clicked = 0;
        list
          .querySelector(".dv-default-tab-action")
          ?.addEventListener("click", () => (clicked += 1), { once: true });
        const content = list.querySelector(".dv-default-tab-content");
        if (content === null) throw new Error("the row has no content");
        middleClick(content);
        expect(clicked).toBe(1);
        expect(tabs(window.container).flat()).toHaveLength(2);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

const press = (target: HTMLElement, key: string, isComposing = false) => {
  const event = new KeyboardEvent("keydown", { key, isComposing, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
};

describe("renaming a Space", () => {
  it.effect(
    "keeps a trimmed name on Enter and on leaving the field, and the old name on Escape or an empty name, and saves it",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        const field = () => window.container.querySelector<HTMLInputElement>(".pico-space-rename");
        const title = () => window.container.querySelector<HTMLElement>(".pico-space-title");
        const rename = (text: string, how: (field: HTMLInputElement) => void) => {
          title()?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
          const input = field();
          if (input === null) throw new Error("no field");
          expect([input.maxLength, document.activeElement === input]).toStrictEqual([40, true]);
          expect(input.selectionEnd).toBe(input.value.length);
          input.value = text;
          how(input);
        };
        rename("  Release work  ", (input) => press(input, "Enter"));
        expect(shownIn(window.container).spaces).toStrictEqual(["Release work *"]);
        expect(field()).toBeNull();
        expect(document.activeElement).toBe(title());
        rename("Nope", (input) => press(input, "Escape"));
        expect(shownIn(window.container).spaces).toStrictEqual(["Release work *"]);
        rename("   ", (input) => press(input, "Enter"));
        expect(shownIn(window.container).spaces).toStrictEqual(["Release work *"]);
        rename("Harbor", (input) => input.blur());
        yield* settled(() => field() === null);
        expect(shownIn(window.container).spaces).toStrictEqual(["Harbor *"]);
        yield* stored((json) => json.includes("Harbor"));

        window.container.querySelector<HTMLElement>('[aria-label="New Space"]')?.click();
        expect(shownIn(window.container).spaces).toStrictEqual(["Harbor", "Space 1 *"]);
        expect(window.container.querySelector('[aria-label="Close Harbor"]')).not.toBeNull();
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "keeps what was typed and the rename itself while a change builds the strip again, and renames from the Space's menu",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        rightClick(chipOf(window.container, "Space 1"));
        expect(entriesIn(window.container)).toStrictEqual(["Rename", "Close"]);
        expect(disabledIn(window.container)).toStrictEqual(["Close"]);
        pick(window.container, "Rename");
        const field = window.container.querySelector<HTMLInputElement>(".pico-space-rename");
        if (field === null) throw new Error("no field");
        field.value = "Release w";
        field.dispatchEvent(new Event("input", { bubbles: true }));
        yield* open(window, "Ada", "space");
        yield* settled(() => shownIn(window.container).spaces.length === 2);
        const after = window.container.querySelector<HTMLInputElement>(".pico-space-rename");
        expect([after === field, after?.value, document.activeElement === field]).toStrictEqual([
          true,
          "Release w",
          true,
        ]);
        field.value = "Release work";
        press(field, "Enter");
        expect(shownIn(window.container).spaces).toStrictEqual(["Release work", "Space 2 *"]);
        yield* stored((json) => json.includes("Release work"));
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("renaming with an input method", () => {
  it.effect("ignores the Enter that confirms a candidate and the Escape that cancels one", () =>
    Effect.gen(function* () {
      const window = yield* show;
      window.container
        .querySelector<HTMLElement>(".pico-space-title")
        ?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      const field = window.container.querySelector<HTMLInputElement>(".pico-space-rename");
      if (field === null) throw new Error("no field");
      field.value = "Ni hao";
      expect(press(field, "Enter", true).defaultPrevented).toBe(false);
      expect(press(field, "Escape", true).defaultPrevented).toBe(false);
      expect(window.container.querySelector(".pico-space-rename")).toBe(field);
      press(field, "Enter");
      expect(shownIn(window.container).spaces).toStrictEqual(["Ni hao *"]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("leaving the rename field", () => {
  it.effect("keeps the control that was pressed in the page, so its click lands", () =>
    Effect.gen(function* () {
      const window = yield* show;
      yield* open(window, "Ada", "space");
      yield* settled(() => shownIn(window.container).spaces.length === 2);
      chipOf(window.container, "Space 1").querySelector<HTMLElement>("button")?.click();
      chipOf(window.container, "Space 1")
        .querySelector("button")
        ?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      const field = window.container.querySelector<HTMLInputElement>(".pico-space-rename");
      if (field === null) throw new Error("no field");
      field.value = "Harbor";
      const x = chipOf(window.container, "Space 2").querySelector<HTMLElement>(".pico-space-close");
      x?.focus();
      yield* settled(() => window.container.querySelector(".pico-space-rename") === null);
      expect([x?.isConnected, shownIn(window.container).spaces]).toStrictEqual([
        true,
        ["Harbor *", "Space 2"],
      ]);
      expect(x?.getAttribute("aria-label")).toBe("Close Space 2");
      expect(
        window.container.querySelector('[data-space] [aria-label="Close Harbor"]'),
      ).not.toBeNull();
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
