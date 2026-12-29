// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import {
  deviceStore,
  entriesIn,
  hello,
  settled,
  show,
  shownIn,
  stored,
  todoList,
} from "../../../test/spaces.ts";
import { chipOf, open, tabs, type Window } from "../../../test/closed.ts";

const closedWindows: Array<string> = [];
Object.assign(globalThis, {
  picoDesktop: { closeWindow: () => Promise.resolve(void closedWindows.push("closed")) },
});
afterEach(() => void (closedWindows.length = 0));

const shownTab = (container: HTMLElement) => {
  const id = container.querySelector<HTMLElement>(
    ".pico-space-dock:not([hidden]) .dv-groupview:not(.dv-edge-group) .dv-tab.dv-active-tab",
  )?.dataset["tabPanelId"];
  return container.querySelector(`.pico-tab[data-tab="${id}"]`)?.textContent;
};

const noticeIn = (container: HTMLElement) => {
  const notice = container.querySelector<HTMLElement>(".pico-notice");
  return notice === null || notice.hidden ? null : notice.textContent;
};

const withTabs = (window: Window, ...names: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    for (const name of names) yield* open(window, name);
    yield* settled(() => tabs(window.container)[0]?.length === names.length);
  });

describe("the commands of tabs, Panels and the window", () => {
  it.effect(
    "close the tab shown in the Panel in use, then the empty Panel, then the Space, and last the window, one for each press",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        const { container, run, runAsync } = window;
        yield* withTabs(window, "Ada", "Bob");
        expect(shownTab(container)).toBe("Hello Bob");
        run("pico/ui/close-tab");
        yield* settled(() => tabs(container)[0]?.length === 1);
        expect(shownTab(container)).toBe("Hello Ada");
        expect(closedWindows).toStrictEqual([]);

        yield* Queue.offer(window.requests, {
          feature: todoList,
          props: {},
          where: "beside",
          caller: null,
          from: { feature: hello, props: { name: "Ada" } },
        });
        yield* settled(() => tabs(container).length === 2);
        expect(shownIn(container).panels).toStrictEqual([[hello], [todoList]]);
        run("pico/ui/close-tab");
        yield* settled(() => shownIn(container).panels[1]?.length === 0);
        expect(shownIn(container).panels).toStrictEqual([[hello], []]);
        run("pico/ui/close-tab");
        yield* settled(() => shownIn(container).panels.length === 1);
        expect(shownIn(container).panels).toStrictEqual([[hello]]);
        run("pico/ui/close-tab");
        yield* settled(() => shownIn(container).panels[0]?.length === 0);
        container.querySelector<HTMLElement>('[aria-label="New Space"]')?.click();
        yield* settled(() => shownIn(container).spaces.length === 2);
        run("pico/ui/close-tab");
        yield* settled(() => shownIn(container).spaces.length === 1);
        expect(noticeIn(container)).toContain("Closed Space 2");
        expect(closedWindows).toStrictEqual([]);

        yield* Effect.promise(() => runAsync("pico/ui/close-tab"));
        expect(closedWindows).toStrictEqual(["closed"]);
        expect(shownIn(container).spaces).toStrictEqual(["Space 1 *"]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("close the window at once, with the page's bridge", () =>
    Effect.gen(function* () {
      const { runAsync } = yield* show;
      yield* Effect.promise(() => runAsync("pico/ui/close-window"));
      expect(closedWindows).toStrictEqual(["closed"]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "show the nth tab of the Panel in use, the last one for 9, and nothing for a number with no tab",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        const { container, run } = window;
        yield* withTabs(window, "Ada", "Bob", "Cy");
        expect(shownTab(container)).toBe("Hello Cy");
        run("pico/ui/go-to-tab-1");
        yield* settled(() => shownTab(container) === "Hello Ada");
        run("pico/ui/go-to-tab-2");
        yield* settled(() => shownTab(container) === "Hello Bob");
        run("pico/ui/go-to-tab-4");
        yield* settled(() => false);
        expect(shownTab(container)).toBe("Hello Bob");
        run("pico/ui/go-to-tab-9");
        yield* settled(() => shownTab(container) === "Hello Cy");
        expect(shownTab(container)).toBe("Hello Cy");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "move the focus into the field of the tab they show that asks for it, from the field of the tab that leaves",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        const { container, run } = window;
        yield* withTabs(window, "Ada", "Bob");
        const fieldOf = (name: string) =>
          [...container.querySelectorAll<HTMLElement>(".pico-tab")]
            .find((tab) => tab.textContent?.includes(`Hello ${name}`))
            ?.querySelector<HTMLElement>("[data-autofocus]");
        fieldOf("Bob")?.focus();
        expect(document.activeElement).toBe(fieldOf("Bob"));
        run("pico/ui/go-to-tab-1");
        yield* settled(() => document.activeElement === fieldOf("Ada"));
        run("pico/ui/go-to-tab-2");
        yield* settled(() => document.activeElement === fieldOf("Bob"));
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "open the menu of the Panel in use at its + button, and reopen the newest closed tab",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        const { container, run } = window;
        yield* withTabs(window, "Ada", "Bob");
        run("pico/ui/open-tab");
        yield* settled(() => entriesIn(container).length > 0);
        expect(entriesIn(container)).toContain(todoList);
        expect(
          container.querySelector('.pico-panel-add[data-command="pico/ui/open-tab"]'),
        ).not.toBeNull();

        run("pico/ui/reopen-closed");
        yield* settled(() => false);
        expect(tabs(container)).toStrictEqual([["Hello Ada", "Hello Bob"]]);
        run("pico/ui/close-tab");
        yield* settled(() => tabs(container)[0]?.length === 1);
        run("pico/ui/reopen-closed");
        yield* settled(() => tabs(container)[0]?.length === 2);
        expect(tabs(container)).toStrictEqual([["Hello Ada", "Hello Bob"]]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "keep the name typed for a Space that closes, and for the one open when the window closes",
    () =>
      Effect.gen(function* () {
        const { container, run, runAsync } = yield* show;
        container.querySelector<HTMLElement>('[aria-label="New Space"]')?.click();
        yield* settled(() => shownIn(container).spaces.length === 2);
        chipOf(container, "Space 2")
          .querySelector(".pico-space-title")
          ?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
        const field = container.querySelector<HTMLInputElement>(".pico-space-rename");
        if (field === null) throw new Error("no rename field");
        field.value = "harbor";
        run("pico/ui/close-tab");
        yield* settled(() => shownIn(container).spaces.length === 1);
        expect(noticeIn(container)).toContain("Closed harbor");

        container
          .querySelector<HTMLElement>(".pico-space-title")
          ?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
        const again = container.querySelector<HTMLInputElement>(".pico-space-rename");
        if (again === null) throw new Error("no rename field");
        again.value = "dock";
        yield* Effect.promise(() => runAsync("pico/ui/close-window"));
        yield* stored((layout) => layout.includes('"dock"'));
        expect(shownIn(container).spaces).toStrictEqual(["dock *"]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
