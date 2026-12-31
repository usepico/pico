// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";
import {
  deviceStore,
  entriesIn,
  hello,
  settled,
  show,
  shownIn,
  todoList,
} from "../../../test/spaces.ts";
import { chipOf, middleClick, open, tabOf, tabs, type Window } from "../../../test/closed.ts";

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
    "put the focus in the tab they show after closing a tab, an empty Panel and a Space, and after reopening a tab, and leave a mouse close alone",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        const { container, run } = window;
        yield* withTabs(window, "Ada", "Bob");
        const fieldOf = (name: string) =>
          [...container.querySelectorAll<HTMLElement>(".pico-tab")]
            .find((tab) => tab.textContent?.includes(`Hello ${name}`))
            ?.querySelector<HTMLElement>("[data-autofocus]");
        const focusedOn = (name: string) =>
          settled(() => document.activeElement === fieldOf(name)).pipe(
            Effect.andThen(Effect.sync(() => expect(document.activeElement).toBe(fieldOf(name)))),
          );
        (document.activeElement as HTMLElement | null)?.blur();

        run("pico/ui/close-tab");
        yield* settled(() => tabs(container)[0]?.length === 1);
        yield* focusedOn("Ada");
        (document.activeElement as HTMLElement | null)?.blur();
        run("pico/ui/reopen-closed");
        yield* settled(() => tabs(container)[0]?.length === 2);
        yield* focusedOn("Bob");

        // A tab that a click on its close button closes leaves the focus where it falls.
        (document.activeElement as HTMLElement | null)?.blur();
        container
          .querySelector<HTMLElement>(".dv-tab.dv-active-tab .dv-default-tab-action")
          ?.click();
        yield* settled(() => tabs(container)[0]?.length === 1);
        yield* settled(() => false);
        expect(document.activeElement).toBe(document.body);

        yield* Queue.offer(window.requests, {
          feature: todoList,
          props: {},
          where: "beside",
          caller: null,
          from: { feature: hello, props: { name: "Ada" } },
        });
        yield* settled(() => tabs(container).length === 2);
        run("pico/ui/close-tab");
        yield* settled(() => shownIn(container).panels[1]?.length === 0);
        run("pico/ui/close-tab");
        yield* settled(() => shownIn(container).panels.length === 1);
        yield* focusedOn("Ada");

        container.querySelector<HTMLElement>('[aria-label="New Space"]')?.click();
        yield* settled(() => shownIn(container).spaces.length === 2);
        (document.activeElement as HTMLElement | null)?.blur();
        run("pico/ui/close-tab");
        yield* settled(() => shownIn(container).spaces.length === 1);
        yield* focusedOn("Ada");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("put the focus in the tab of a Space that a key reopens", () =>
    Effect.gen(function* () {
      const window = yield* show;
      const { container, run } = window;
      yield* open(window, "Cy", "space");
      yield* settled(() => shownIn(container).spaces.length === 2);
      yield* settled(() => tabs(container)[0]?.[0] === "Hello Cy");
      middleClick(chipOf(container, "Space 2"));
      yield* settled(() => shownIn(container).spaces.length === 1);
      (document.activeElement as HTMLElement | null)?.blur();
      run("pico/ui/reopen-closed");
      yield* settled(() => shownIn(container).spaces.length === 2);
      const field = () =>
        [...container.querySelectorAll<HTMLElement>(".pico-tab")]
          .find((tab) => tab.textContent?.includes("Hello Cy"))
          ?.querySelector<HTMLElement>("[data-autofocus]");
      yield* settled(() => document.activeElement === field());
      expect(document.activeElement).toBe(field());
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "keep the focus in the field of the tab they show when a frame queued before it takes the focus away once it has landed",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        const { container, run } = window;
        yield* withTabs(window, "Ada", "Bob");
        const field = [...container.querySelectorAll<HTMLElement>(".pico-tab")]
          .find((tab) => tab.textContent?.includes("Hello Ada"))
          ?.querySelector<HTMLElement>("[data-autofocus]");
        const frames: Array<FrameRequestCallback> = [];
        const real = globalThis.requestAnimationFrame;
        globalThis.requestAnimationFrame = (callback) => frames.push(callback);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            globalThis.requestAnimationFrame = real;
          }),
        );
        const frame = Effect.gen(function* () {
          for (const callback of frames.splice(0)) callback(0);
          yield* Effect.yieldNow.pipe(Effect.repeat({ times: 20 }));
        });
        requestAnimationFrame(() => {
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        });
        run("pico/ui/go-to-tab-1");
        expect(document.activeElement).toBe(field);
        yield* frame;
        yield* frame;
        expect(document.activeElement).toBe(field);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "put the focus back in the field of the tab they show when the person pressed a key before a frame takes the focus away",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        const { container, run } = window;
        yield* withTabs(window, "Ada", "Bob");
        const field = [...container.querySelectorAll<HTMLElement>(".pico-tab")]
          .find((tab) => tab.textContent?.includes("Hello Ada"))
          ?.querySelector<HTMLElement>("[data-autofocus]");
        const frames: Array<FrameRequestCallback> = [];
        const real = globalThis.requestAnimationFrame;
        globalThis.requestAnimationFrame = (callback) => frames.push(callback);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            globalThis.requestAnimationFrame = real;
          }),
        );
        const frame = Effect.gen(function* () {
          for (const callback of frames.splice(0)) callback(0);
          yield* Effect.yieldNow.pipe(Effect.repeat({ times: 20 }));
        });
        requestAnimationFrame(() => {
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        });
        run("pico/ui/go-to-tab-1");
        expect(document.activeElement).toBe(field);
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
        yield* frame;
        yield* frame;
        expect(document.activeElement).toBe(field);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  describe("when a card takes the place of the field a shown tab's landing used, in the frame after the landing", () => {
    const shownWithFrameHeld = Effect.gen(function* () {
      const window = yield* show;
      const { container, run } = window;
      yield* withTabs(window, "Ada", "Bob");
      const tab = [...container.querySelectorAll<HTMLElement>(".pico-tab")].find((each) =>
        each.textContent?.includes("Hello Ada"),
      );
      const field = tab?.querySelector<HTMLElement>("[data-autofocus]");
      const frames: Array<FrameRequestCallback> = [];
      const real = globalThis.requestAnimationFrame;
      globalThis.requestAnimationFrame = (callback) => frames.push(callback);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          globalThis.requestAnimationFrame = real;
        }),
      );
      run("pico/ui/go-to-tab-1");
      expect(document.activeElement).toBe(field);
      const takePlace = (focusQuestion = true) => {
        const answer = document.createElement("textarea");
        answer.setAttribute("aria-label", "Answer");
        answer.setAttribute("data-autofocus", "");
        const question = document.createElement("h2");
        question.tabIndex = -1;
        question.setAttribute("aria-label", "Question");
        tab?.prepend(answer);
        tab?.append(question);
        field?.remove();
        if (focusQuestion) question.focus();
      };
      const cardFirst = () => {
        const answer = document.createElement("textarea");
        answer.setAttribute("aria-label", "Answer");
        answer.setAttribute("data-autofocus", "");
        const question = document.createElement("h2");
        question.tabIndex = -1;
        question.setAttribute("aria-label", "Question");
        tab?.prepend(answer);
        tab?.append(question);
        question.focus();
      };
      const moveAway = () => {
        const other = document.createElement("button");
        other.setAttribute("aria-label", "Other");
        tab?.append(other);
        other.focus();
      };
      const frame = Effect.gen(function* () {
        for (const callback of frames.splice(0)) callback(0);
        yield* Effect.yieldNow.pipe(Effect.repeat({ times: 20 }));
      });
      return { takePlace, cardFirst, moveAway, removeField: () => field?.remove(), frame };
    });

    it.effect("ends in the answer field", () =>
      Effect.gen(function* () {
        const { takePlace, frame } = yield* shownWithFrameHeld;
        takePlace();
        yield* frame;
        expect(document.activeElement?.getAttribute("aria-label")).toBe("Answer");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
    );

    it.effect("ends in the answer field when the field goes only after that frame", () =>
      Effect.gen(function* () {
        const { cardFirst, removeField, frame } = yield* shownWithFrameHeld;
        cardFirst();
        yield* frame;
        removeField();
        yield* frame;
        expect(document.activeElement?.getAttribute("aria-label")).toBe("Answer");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
    );

    it.effect(
      "ends in the answer field when the card comes after the frame that followed the landing",
      () =>
        Effect.gen(function* () {
          const { takePlace, frame } = yield* shownWithFrameHeld;
          yield* frame;
          takePlace();
          yield* frame;
          expect(document.activeElement?.getAttribute("aria-label")).toBe("Answer");
        }).pipe(Effect.provide(deviceStore), Effect.scoped),
    );

    for (const card of [false, true])
      it.effect(
        `keeps a focus that something else moved to another control of the tab${card ? ", when the card takes the place of the field before the next frame" : ""}`,
        () =>
          Effect.gen(function* () {
            const { takePlace, moveAway, frame } = yield* shownWithFrameHeld;
            moveAway();
            if (card) takePlace(false);
            yield* frame;
            expect(document.activeElement?.getAttribute("aria-label")).toBe("Other");
            yield* frame;
            expect(document.activeElement?.getAttribute("aria-label")).toBe("Other");
          }).pipe(Effect.provide(deviceStore), Effect.scoped),
      );

    it.effect(
      "ends on the question when the person typed in that frame and the card comes later",
      () =>
        Effect.gen(function* () {
          const { takePlace, frame } = yield* shownWithFrameHeld;
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
          yield* frame;
          takePlace();
          yield* frame;
          expect(document.activeElement?.getAttribute("aria-label")).toBe("Question");
        }).pipe(Effect.provide(deviceStore), Effect.scoped),
    );
  });

  it.effect(
    "put the focus on the title of a tab whose content is still loading and then in its field, unless the person moved the focus or it is already inside",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        const { container, run } = window;
        yield* withTabs(window, "Ada", "Bob");
        const field = (name: string) =>
          [...container.querySelectorAll<HTMLElement>(".pico-tab")]
            .find((tab) => tab.textContent?.includes(`Hello ${name}`))
            ?.querySelector<HTMLElement>("[data-autofocus], [data-loading]");
        const loading = (name: string) => {
          const found = field(name);
          if (found === undefined || found === null) throw new Error("no field");
          found.removeAttribute("data-autofocus");
          found.dataset["loading"] = "";
          return found;
        };
        const loaded = (found: HTMLElement) => {
          delete found.dataset["loading"];
          found.setAttribute("data-autofocus", "");
        };
        const title = (name: string) => tabOf(container, name);

        // The title takes the focus at once, and the field once it appears.
        const ada = loading("Ada");
        run("pico/ui/go-to-tab-1");
        yield* TestClock.adjust("10 millis");
        expect(document.activeElement).toBe(title("Ada"));
        loaded(ada);
        yield* TestClock.adjust("100 millis");
        expect(document.activeElement).toBe(ada);

        // A person who moved the focus meanwhile keeps it.
        const bob = loading("Bob");
        run("pico/ui/go-to-tab-2");
        yield* TestClock.adjust("10 millis");
        const elsewhere = document.createElement("input");
        document.body.append(elsewhere);
        elsewhere.focus();
        loaded(bob);
        yield* TestClock.adjust("100 millis");
        expect(document.activeElement).toBe(elsewhere);
        elsewhere.remove();

        // A focus already inside the tab named stays.
        const inside = loading("Bob");
        inside.focus();
        run("pico/ui/go-to-tab-2");
        yield* TestClock.adjust("100 millis");
        expect(document.activeElement).toBe(inside);

        // A person who clicks the tab the key left keeps the focus there, though it was there before the key.
        const ada2 = loading("Ada");
        title("Bob").focus();
        run("pico/ui/go-to-tab-1");
        yield* TestClock.adjust("10 millis");
        expect(document.activeElement).toBe(title("Ada"));
        title("Bob").focus();
        yield* TestClock.adjust("100 millis");
        expect(document.activeElement).toBe(title("Bob"));
        loaded(ada2);
        yield* TestClock.adjust("100 millis");
        expect(document.activeElement).toBe(title("Bob"));
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "leave the focus on the page where a person puts it after the title of a tab with no field has it",
    () =>
      Effect.gen(function* () {
        const window = yield* show;
        const { container, run } = window;
        yield* withTabs(window, "Ada", "Bob");
        const none = [...container.querySelectorAll<HTMLElement>(".pico-tab")]
          .find((tab) => tab.textContent?.includes("Hello Ada"))
          ?.querySelector<HTMLElement>("[data-autofocus]");
        none?.removeAttribute("data-autofocus");
        tabOf(container, "Bob").focus();
        run("pico/ui/go-to-tab-1");
        yield* TestClock.adjust("10 millis");
        expect(document.activeElement).toBe(tabOf(container, "Ada"));
        tabOf(container, "Ada").blur();
        expect(document.activeElement).toBe(document.body);
        yield* TestClock.adjust("100 millis");
        expect(document.activeElement).toBe(document.body);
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

  it.effect("keep the name typed for a Space that closes", () =>
    Effect.gen(function* () {
      const { container, run } = yield* show;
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
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("leave the rename of a Space going when another Space closes", () =>
    Effect.gen(function* () {
      const { container } = yield* show;
      container.querySelector<HTMLElement>('[aria-label="New Space"]')?.click();
      yield* settled(() => shownIn(container).spaces.length === 2);
      chipOf(container, "Space 2")
        .querySelector(".pico-space-title")
        ?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      expect(container.querySelector(".pico-space-rename")).not.toBeNull();
      middleClick(chipOf(container, "Space 1"));
      yield* settled(() => shownIn(container).spaces.length === 1);
      expect(container.querySelector(".pico-space-rename")).not.toBeNull();
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
