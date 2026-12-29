// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { deviceStore, hello, pick, settled, showWith, stored } from "../../../../test/spaces.ts";
import type { Plugin } from "@usepico/ui-page/front-end";
import {
  middleClick,
  open,
  rightClick,
  tabOf,
  tabs,
  type Window,
} from "../../../../test/closed.ts";

const show = showWith((plugins) =>
  Stream.make(
    plugins.map((plugin): Plugin =>
      plugin._tag === "Broken" || plugin.plugin !== "acme/greet"
        ? plugin
        : {
            ...plugin,
            titles: [
              {
                key: `feature/${hello}`,
                of: (props) => Stream.succeed(`Hello ${(props as { readonly name: string }).name}`),
              },
            ],
          },
    ),
  ),
);

const press = (type: "keydown" | "keyup", init: KeyboardEventInit) => {
  const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
  document.body.dispatchEvent(event);
  return event;
};

const holdControl = () => press("keydown", { key: "Control", ctrlKey: true });
const releaseControl = () => press("keyup", { key: "Control" });

const next = ({ run }: Window) => run("pico/ui/next-recent-tab");
const previous = ({ run }: Window) => run("pico/ui/previous-recent-tab");

const shownTab = (container: HTMLElement) => {
  const id = container.querySelector<HTMLElement>(
    ".pico-space-dock:not([hidden]) .dv-groupview.dv-active-group:not(.dv-edge-group) .dv-tab.dv-active-tab",
  )?.dataset["tabPanelId"];
  return container.querySelector(`.pico-tab[data-tab="${id}"]`)?.textContent;
};

const currentSpace = (container: HTMLElement) =>
  container.querySelector('.pico-space-title[aria-pressed="true"]')?.textContent;

const listed = (container: HTMLElement) => {
  const overlay = container.querySelector<HTMLElement>(".pico-recent");
  return overlay === null || overlay.hidden
    ? null
    : [...overlay.querySelectorAll(".pico-recent-row")].map(
        (row) =>
          `${row.querySelector(".pico-recent-space")?.textContent}: ${row.querySelector(".pico-recent-name")?.textContent}${row.getAttribute("aria-selected") === "true" ? " *" : ""}`,
      );
};

const announced = (container: HTMLElement) =>
  container.querySelector('div.pico-visually-hidden[role="status"]')?.textContent;

const withTabs = (window: Window, ...names: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    for (const name of names) yield* open(window, name);
    yield* settled(
      () =>
        document.querySelectorAll(".pico-tab").length >= names.length &&
        [...document.querySelectorAll(".pico-tab")].every((tab) => tab.textContent !== ""),
    );
  });

const inSpace = (window: Window, name: string) =>
  Effect.gen(function* () {
    const before = document.querySelectorAll(".pico-space-title").length;
    yield* open(window, name, "space");
    yield* settled(() => document.querySelectorAll(".pico-space-title").length > before);
  });

const besideFirst = (window: Window, name: string) =>
  Queue.offer(window.requests, {
    feature: hello,
    props: { name },
    where: "beside",
    caller: null,
    from: { feature: hello, props: { name: "Ada" } },
  });

describe("a quick press of the switcher", () => {
  it.effect("goes back to the tab used before, and again to return", () =>
    Effect.gen(function* () {
      const window = yield* show;
      const { container } = window;
      yield* withTabs(window, "Ada", "Bob", "Cy");
      expect(shownTab(container)).toBe("Hello Cy");
      next(window);
      expect(shownTab(container)).toBe("Hello Bob");
      next(window);
      expect(shownTab(container)).toBe("Hello Cy");
      previous(window);
      expect(shownTab(container)).toBe("Hello Ada");
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("crosses Panels and Spaces, and shows the Space that holds the tab", () =>
    Effect.gen(function* () {
      const window = yield* show;
      const { container } = window;
      yield* withTabs(window, "Ada");
      yield* besideFirst(window, "Bob");
      yield* settled(() => tabs(container).length === 2);
      expect(shownTab(container)).toBe("Hello Bob");
      next(window);
      expect(shownTab(container)).toBe("Hello Ada");
      next(window);
      expect(shownTab(container)).toBe("Hello Bob");

      yield* inSpace(window, "Cy");
      expect(currentSpace(container)).toBe("Space 2");
      next(window);
      expect(currentSpace(container)).toBe("Space 1");
      expect(shownTab(container)).toBe("Hello Bob");
      next(window);
      expect(currentSpace(container)).toBe("Space 2");
      expect(shownTab(container)).toBe("Hello Cy");
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("opens the choice at the release, and shows no list when the release comes first", () =>
    Effect.gen(function* () {
      const window = yield* show;
      const { container } = window;
      yield* withTabs(window, "Ada", "Bob");
      holdControl();
      next(window);
      expect(listed(container)).toBeNull();
      releaseControl();
      expect(shownTab(container)).toBe("Hello Ada");
      yield* TestClock.adjust("500 millis");
      expect(listed(container)).toBeNull();

      // The release came before the command started: it switches at once and leaves nothing open.
      holdControl();
      releaseControl();
      next(window);
      expect(shownTab(container)).toBe("Hello Bob");
      yield* TestClock.adjust("500 millis");
      expect(listed(container)).toBeNull();
      releaseControl();
      expect(shownTab(container)).toBe("Hello Bob");
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "does nothing with one tab, none, or an empty Space, and no tab of an empty Space is listed",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        const { container } = window;
        next(window);
        previous(window);
        yield* withTabs(window, "Ada");
        next(window);
        expect(shownTab(container)).toBe("Hello Ada");
        yield* inSpace(window, "Bob");
        container.querySelector<HTMLElement>('[aria-label="New Space"]')?.click();
        yield* settled(() => document.querySelectorAll(".pico-space-title").length === 3);
        holdControl();
        next(window);
        yield* TestClock.adjust("200 millis");
        expect(listed(container)).toStrictEqual(["Space 2: Hello Bob *", "Space 1: Hello Ada"]);
        releaseControl();
        expect(currentSpace(container)).toBe("Space 2");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("the list of the switcher while Control is held", () => {
  it.effect(
    "shows the tabs by most recent use with their Space after 120 ms, and moves, wraps and opens",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        const { container } = window;
        yield* withTabs(window, "Ada", "Bob");
        yield* inSpace(window, "Cy");
        yield* withTabs(window, "Dee");
        holdControl();
        next(window);
        yield* TestClock.adjust("100 millis");
        expect(listed(container)).toBeNull();
        expect(announced(container)).toBe("Hello Cy, Space 2");
        yield* TestClock.adjust("30 millis");
        expect(listed(container)).toStrictEqual([
          "Space 2: Hello Dee",
          "Space 2: Hello Cy *",
          "Space 1: Hello Bob",
          "Space 1: Hello Ada",
        ]);
        next(window);
        expect(announced(container)).toBe("Hello Bob, Space 1");
        next(window);
        next(window);
        expect(listed(container)?.at(0)).toBe("Space 2: Hello Dee *");
        previous(window);
        previous(window);
        expect(announced(container)).toBe("Hello Bob, Space 1");
        expect(listed(container)).toContain("Space 1: Hello Bob *");
        // Walking the list changed no tab and no order.
        expect(shownTab(container)).toBe("Hello Dee");
        expect(currentSpace(container)).toBe("Space 2");
        releaseControl();
        expect(listed(container)).toBeNull();
        expect(announced(container)).toBe("");
        expect(currentSpace(container)).toBe("Space 1");
        expect(shownTab(container)).toBe("Hello Bob");

        // Only the tab opened moved to the front: Bob, Dee, Cy, Ada.
        holdControl();
        next(window);
        next(window);
        yield* TestClock.adjust("200 millis");
        expect(listed(container)).toStrictEqual([
          "Space 1: Hello Bob",
          "Space 2: Hello Dee",
          "Space 2: Hello Cy *",
          "Space 1: Hello Ada",
        ]);
        releaseControl();
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("goes back from the first step to the oldest tab", () =>
    Effect.gen(function* () {
      const window = yield* show;
      const { container } = window;
      yield* withTabs(window, "Ada", "Bob", "Cy");
      holdControl();
      previous(window);
      releaseControl();
      expect(shownTab(container)).toBe("Hello Ada");
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "closes on Escape, which nothing else sees, and leaves the tab and the focus as they were",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        const { container } = window;
        yield* withTabs(window, "Ada", "Bob");
        const field = [...container.querySelectorAll<HTMLElement>(".pico-tab[data-tab]")]
          .find((tab) => tab.textContent === "Hello Bob")
          ?.querySelector<HTMLInputElement>('input[aria-label="Greeting"]');
        expect(field).toBeTruthy();
        field?.focus();
        expect(document.activeElement).toBe(field);
        const seen: Array<string> = [];
        document.addEventListener("keydown", (event) => seen.push(event.key));
        holdControl();
        next(window);
        yield* TestClock.adjust("200 millis");
        expect(listed(container)).not.toBeNull();
        const escape = press("keydown", { key: "Escape", ctrlKey: true });
        expect(escape.defaultPrevented).toBe(true);
        expect(listed(container)).toBeNull();
        expect(seen).toStrictEqual(["Control"]);
        releaseControl();
        expect(shownTab(container)).toBe("Hello Bob");
        expect(document.activeElement).toBe(field);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("ends when the window loses the focus, with the tab left as it was", () =>
    Effect.gen(function* () {
      const window = yield* show;
      const { container } = window;
      yield* withTabs(window, "Ada", "Bob");
      holdControl();
      next(window);
      yield* TestClock.adjust("200 millis");
      globalThis.dispatchEvent(new Event("blur"));
      expect(listed(container)).toBeNull();
      expect(announced(container)).toBe("");
      releaseControl();
      expect(shownTab(container)).toBe("Hello Bob");
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("ends at a release while a dialog is open, with the tab left as it was", () =>
    Effect.gen(function* () {
      const window = yield* show;
      const { container } = window;
      yield* withTabs(window, "Ada", "Bob");
      holdControl();
      next(window);
      const dialog = document.createElement("dialog");
      dialog.setAttribute("open", "");
      document.body.append(dialog);
      releaseControl();
      dialog.remove();
      expect(shownTab(container)).toBe("Hello Bob");
      expect(listed(container)).toBeNull();
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "drops a tab that closes, passes the choice on when it was the chosen one, and ends when none is left to go to",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        const { container } = window;
        yield* withTabs(window, "Ada", "Bob", "Cy");
        holdControl();
        next(window);
        next(window);
        yield* TestClock.adjust("200 millis");
        expect(listed(container)).toStrictEqual([
          "Space 1: Hello Cy",
          "Space 1: Hello Bob",
          "Space 1: Hello Ada *",
        ]);
        middleClick(tabOf(container, "Ada"));
        yield* settled(() => listed(container)?.length === 2);
        expect(listed(container)).toStrictEqual(["Space 1: Hello Cy *", "Space 1: Hello Bob"]);
        expect(announced(container)).toBe("Hello Cy, Space 1");
        middleClick(tabOf(container, "Bob"));
        yield* settled(() => listed(container) === null);
        expect(announced(container)).toBe("");
        releaseControl();
        expect(shownTab(container)).toBe("Hello Cy");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("is removed with the page scope", () =>
    Effect.gen(function* () {
      const window = yield* show;
      const { container } = window;
      yield* withTabs(window, "Ada", "Bob");
      holdControl();
      next(window);
      yield* TestClock.adjust("200 millis");
      expect(container.querySelector(".pico-recent")).not.toBeNull();
      yield* window.close;
      expect(document.querySelector(".pico-recent")).toBeNull();
      releaseControl();
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("the order of recently used tabs", () => {
  it.effect(
    "is what a saved layout gives after a restart: the shown tab of each Panel, then the rest in Panel order",
    () =>
      Effect.gen(function* () {
        const first = yield* show;
        yield* withTabs(first, "Ada", "Bob", "Cy");
        first.run("pico/ui/go-to-tab-1");
        first.run("pico/ui/go-to-tab-2");
        first.run("pico/ui/go-to-tab-3");
        yield* inSpace(first, "Dee");
        yield* stored(
          (json) =>
            json.includes('"activeView":"tab-3"') &&
            json.includes("Space 2") &&
            json.includes("tab-4"),
        );
        holdControl();
        next(first);
        previous(first);
        yield* TestClock.adjust("200 millis");
        expect(listed(first.container)).toStrictEqual([
          "Space 2: Hello Dee *",
          "Space 1: Hello Cy",
          "Space 1: Hello Bob",
          "Space 1: Hello Ada",
        ]);
        releaseControl();
        yield* first.close;

        const second = yield* show;
        holdControl();
        next(second);
        yield* TestClock.adjust("200 millis");
        expect(listed(second.container)).toStrictEqual([
          "Space 2: Hello Dee",
          "Space 1: Hello Cy *",
          "Space 1: Hello Ada",
          "Space 1: Hello Bob",
        ]);
        releaseControl();
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "keeps a tab moved to another Space in the list under its new Space, drops a closed one, and puts a reopened one first",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        const { container, run } = window;
        yield* withTabs(window, "Ada", "Bob", "Cy");
        rightClick(tabOf(container, "Ada"));
        pick(container, "New Space");
        yield* settled(() => currentSpace(container) === "Space 2");
        const list = Effect.gen(function* () {
          holdControl();
          next(window);
          yield* TestClock.adjust("200 millis");
          const rows = listed(container);
          releaseControl();
          return rows;
        });
        expect(yield* list).toStrictEqual([
          "Space 2: Hello Ada",
          "Space 1: Hello Cy *",
          "Space 1: Hello Bob",
        ]);
        expect(currentSpace(container)).toBe("Space 1");

        middleClick(tabOf(container, "Bob"));
        yield* settled(() => tabs(container)[0]?.length === 1);
        expect(yield* list).toStrictEqual(["Space 1: Hello Cy", "Space 2: Hello Ada *"]);
        run("pico/ui/reopen-closed");
        yield* settled(() => tabs(container)[0]?.length === 2);
        expect(yield* list).toStrictEqual([
          "Space 1: Hello Bob",
          "Space 2: Hello Ada *",
          "Space 1: Hello Cy",
        ]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
