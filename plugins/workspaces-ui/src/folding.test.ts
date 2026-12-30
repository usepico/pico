// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { click, platform, rightClick, send, settled, show } from "../test/tree.ts";
import { extend, plugin } from "../test/groups.ts";
import { demo } from "../test/menus.ts";
import {
  dom,
  ended,
  focusIn,
  heading,
  idOf,
  many,
  marked,
  minute,
  moreOf,
  names,
  pointer,
  ranked,
  spoken,
  tabOf,
  titlesOf,
  reached,
} from "../test/folding.ts";

describe("a group that holds many sessions", () => {
  it.effect("draws five and the rest behind a button that shows them and hides them again", () =>
    Effect.gen(function* () {
      const { element } = yield* many(12);
      expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4));
      expect(moreOf(element)).toBe("Show 7 more");
      click(element, "[data-more]");
      yield* reached(() => titlesOf(element).length === 12);
      expect(moreOf(element)).toBe("Show less");
      click(element, "[data-more]");
      yield* reached(() => titlesOf(element).length === 5);
      expect(moreOf(element)).toBe("Show 7 more");
    }).pipe(Effect.scoped),
  );

  it.effect("has no button when nothing is hidden, and has one when a session is", () =>
    Effect.gen(function* () {
      const { element } = yield* many(5);
      expect(titlesOf(element)).toHaveLength(5);
      expect(moreOf(element)).toBeNull();
      const six = yield* many(6);
      expect(titlesOf(six.element)).toHaveLength(5);
      expect(moreOf(six.element)).toBe("Show 1 more");
    }).pipe(Effect.scoped),
  );

  it.effect("draws a session with a mark in its place beyond the fifth, and counts the rest", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(12);
      yield* daemon.set.unread([marked(8, "unread"), marked(10, "needs you")]);
      yield* reached(() => titlesOf(element).length === 7);
      expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4, 8, 10));
      expect(moreOf(element)).toBe("Show 5 more");
    }).pipe(Effect.scoped),
  );

  it.effect("applies the limit to a plugin's group as well", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(
        8,
        plugin(
          "acme/all-ui",
          extend((all) => [
            { id: "acme/all-ui/all", title: "All", sessions: all.flatMap((g) => g.sessions) },
          ]),
        ),
      );
      yield* daemon.set.unread([marked(7, "failed")]);
      yield* reached(() => titlesOf(element).length === 6);
      expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4, 7));
      expect(moreOf(element)).toBe("Show 2 more");
    }).pipe(Effect.scoped),
  );
});

describe("a collapsed group", () => {
  it.effect(
    "draws its heading with the count of each mark, stays collapsed at the next start, and opens again",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* many(12);
        yield* daemon.set.unread([
          marked(11, "running"),
          marked(9, "unread"),
          marked(8, "failed"),
          marked(10, "unread"),
          marked(7, "needs you"),
        ]);
        yield* reached(() => titlesOf(element).length === 10);
        expect(heading(element)?.getAttribute("aria-expanded")).toBe("true");
        click(element, "h2 button");
        yield* reached(() => heading(element)?.getAttribute("aria-expanded") === "false");
        expect(titlesOf(element)).toStrictEqual([]);
        expect(spoken(heading(element))).toBe("demo 1 Needs you 1 Failed 2 Unread 1 Running");

        const again = yield* show(daemon.layer);
        yield* reached(() => spoken(heading(again))?.includes("2 Unread") === true);
        expect(heading(again)?.getAttribute("aria-expanded")).toBe("false");

        click(element, "h2 button");
        yield* reached(() => heading(element)?.getAttribute("aria-expanded") === "true");
        expect(titlesOf(element)).toHaveLength(10);
        expect(heading(element)?.textContent).toBe("demo");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ignores what the device holds that is not a list of ids, and a group that is gone",
    () =>
      Effect.gen(function* () {
        const { daemon } = yield* many(3);
        const open = Effect.gen(function* () {
          const element = yield* show(daemon.layer);
          yield* reached(() => heading(element) !== null);
          return heading(element)?.getAttribute("aria-expanded");
        });
        dom.localStorage.setItem("pico/workspaces-ui/collapsed", '{"no":1}');
        expect(yield* open).toBe("true");
        dom.localStorage.setItem(
          "pico/workspaces-ui/collapsed",
          `["a-group-that-is-gone","${demo.id}"]`,
        );
        expect(yield* open).toBe("false");
        dom.localStorage.setItem("pico/workspaces-ui/collapsed", '["a-group-that-is-gone"]');
        expect(yield* open).toBe("true");
      }).pipe(Effect.scoped),
  );
});

describe("a new session begun in a collapsed group", () => {
  it.effect("opens the group once, and a draft that was there at the start does not", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(3);
      yield* daemon.drafts.begin(idOf(15), demo.id);
      yield* daemon.drafts.update(idOf(15), (draft) => ({ ...draft, text: "a" }));
      yield* reached(() => element.querySelectorAll("li").length === 4);
      click(element, "h2 button");
      yield* reached(() => heading(element)?.getAttribute("aria-expanded") === "false");
      const again = yield* show(daemon.layer);
      yield* reached(() => heading(again) !== null);
      expect(heading(again)?.getAttribute("aria-expanded")).toBe("false");
      yield* daemon.drafts.begin(idOf(16), demo.id);
      yield* daemon.drafts.update(idOf(16), (draft) => ({ ...draft, text: "b" }));
      yield* reached(() => heading(element)?.getAttribute("aria-expanded") === "true");
      click(element, "h2 button");
      yield* reached(() => heading(element)?.getAttribute("aria-expanded") === "false");
      yield* settled(() => false, 20);
      expect(heading(element)?.getAttribute("aria-expanded")).toBe("false");
    }).pipe(Effect.scoped),
  );
});

describe("the open session in a group", () => {
  it.effect("is drawn in its place beyond the fifth", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(12);
      yield* daemon.set.tabs([tabOf(9)]);
      yield* reached(() => titlesOf(element).length === 6);
      expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4, 9));
      expect(moreOf(element)).toBe("Show 6 more");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "is drawn at once, also while the pointer is on the list, and stays drawn until it leaves",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* many(12);
        pointer(element, "pointerenter");
        yield* daemon.set.unread([marked(11, "unread")]);
        yield* settled(() => false, 20);
        expect(titlesOf(element)).toHaveLength(5);
        yield* daemon.set.tabs([tabOf(9)]);
        yield* reached(() => titlesOf(element).length === 6);
        expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4, 9));
        yield* daemon.set.tabs([tabOf(1)]);
        yield* reached(
          () =>
            element
              .querySelector(`[title$="${idOf(1)}"] > button`)
              ?.getAttribute("aria-current") === "true",
        );
        expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4, 9));
        pointer(element, "pointerleave");
        yield* reached(() => !titlesOf(element).includes("Title 9"));
        expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4, 11));
      }).pipe(Effect.scoped),
  );

  it.effect("leaves a collapsed group at its heading", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(12);
      click(element, "h2 button");
      yield* reached(() => heading(element)?.getAttribute("aria-expanded") === "false");
      yield* daemon.set.tabs([tabOf(2)]);
      yield* settled(() => false, 20);
      expect(titlesOf(element)).toStrictEqual([]);
      expect(heading(element)?.getAttribute("aria-expanded")).toBe("false");
    }).pipe(Effect.scoped),
  );
});

describe("a click on a heading", () => {
  it.effect(
    "folds with Command on a Mac and with Control elsewhere, and not with Control on a Mac",
    () =>
      Effect.gen(function* () {
        yield* platform("MacIntel");
        const { element } = yield* many(3);
        send(element, "h2 button", "click", { ctrlKey: true });
        yield* settled(() => false, 20);
        expect(heading(element)?.getAttribute("aria-expanded")).toBe("true");
        send(element, "h2 button", "click", { metaKey: true });
        yield* reached(() => heading(element)?.getAttribute("aria-expanded") === "false");
        expect(heading(element)?.getAttribute("aria-expanded")).toBe("false");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not fold while the menu of the heading is open, as the click after a long press",
    () =>
      Effect.gen(function* () {
        const { element } = yield* many(3);
        rightClick(element, "section > div");
        yield* reached(() => element.querySelector('[role="menu"]') !== null);
        click(element, "h2 button");
        yield* settled(() => false, 20);
        expect(heading(element)?.getAttribute("aria-expanded")).toBe("true");
      }).pipe(Effect.scoped),
  );
});

describe("the rows that always are drawn", () => {
  it.effect("include a draft that a plugin put beyond the fifth", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(
        8,
        plugin(
          "acme/all-ui",
          extend((all) => {
            const every = all.flatMap((each) => each.sessions);
            return [
              {
                id: "acme/all-ui/all",
                title: "All",
                sessions: [
                  ...every.filter(({ draft }) => !draft),
                  ...every.filter(({ draft }) => draft),
                ],
              },
            ];
          }),
        ),
      );
      yield* daemon.drafts.begin(idOf(15), demo.id);
      yield* daemon.drafts.update(idOf(15), (draft) => ({ ...draft, text: "a" }));
      yield* reached(() => element.querySelectorAll("section li").length === 7);
      expect(titlesOf(element)).toHaveLength(5);
      expect(moreOf(element)).toBe("Show 3 more");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keep a row that loses its mark while it has the focus, and let it go with the focus",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* many(12);
        yield* daemon.set.unread([marked(8, "unread")]);
        yield* reached(() => titlesOf(element).length === 6);
        focusIn(element, `[title$="${idOf(8)}"] > button`, "focusin");
        yield* daemon.set.unread([]);
        yield* settled(() => false, 20);
        expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4, 8));
        focusIn(element, `[title$="${idOf(8)}"] > button`, "focusout");
        yield* reached(() => titlesOf(element).length === 5);
      }).pipe(Effect.scoped),
  );

  it.effect("keep the button that has the focus when the rows it hid are gone, as Show more", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(7);
      expect(moreOf(element)).toBe("Show 2 more");
      focusIn(element, "[data-more]", "focusin");
      yield* daemon.set.states([
        ...ranked(5),
        ended(5, 6 * minute, true),
        ended(6, 7 * minute, true),
      ]);
      yield* reached(() => titlesOf(element).length === 5 && moreOf(element) === "Show more");
      focusIn(element, "[data-more]", "focusout");
      yield* reached(() => moreOf(element) === null);
    }).pipe(Effect.scoped),
  );
});
