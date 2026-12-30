// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { SessionId } from "@usepico/transcript/api";
import {
  Plugins,
  click,
  daemonDouble,
  platform,
  rightClick,
  send,
  settled,
  show,
  titled,
  workspace,
} from "../test/tree.ts";
import { extend, loadedWith, plugin } from "../test/groups.ts";
import { demo } from "../test/menus.ts";
import type { Element as DomElement, Window } from "happy-dom";

const dom = globalThis as unknown as Window;
const minute = 60_000;
const NOW = Date.UTC(2026, 0, 15, 12, 0, 0);
const idOf = (n: number) => SessionId.make(`01KDVDNA006WS0A7AS7VS1T4T${"0123456789ABCDEFGH"[n]}`);
const ended = (n: number, ago: number, archived = false) => ({
  session: idOf(n),
  running: false,
  needsUser: false,
  lastMessage: NOW - ago,
  archived,
});
const marked = (n: number, mark: "unread" | "needs you" | "failed" | "running") => ({
  session: idOf(n),
  mark,
  readThrough: 0,
});

// Session n has the n-th newest message.
const ranked = (count: number) =>
  Array.from({ length: count }, (_, n) => ended(n, (n + 1) * minute));

const site = workspace(2, "site");
const titlesOf = (element: DomElement) =>
  [...element.querySelectorAll("li [data-own]")].map((own) => own.textContent?.slice(0, 7));
const names = (...ns: ReadonlyArray<number>) => ns.map((n) => `Title ${"0123456789ABCDEFGH"[n]}`);
// What a screen reader gets from a heading: the visible marks and numbers are hidden from it.
const spoken = (button: DomElement | null) => {
  const copy = button?.cloneNode(true) as DomElement | undefined;
  copy?.querySelectorAll("[aria-hidden]").forEach((each) => each.remove());
  return copy?.textContent;
};
const moreOf = (element: DomElement) => element.querySelector("[data-more]")?.textContent ?? null;
const heading = (element: DomElement) => element.querySelector("h2 button");
const list = (element: DomElement) => {
  const found = element.querySelector("nav > div > section")?.parentElement;
  if (found === null || found === undefined) throw new Error("no list");
  return found;
};
const pointer = (element: DomElement, type: "pointerenter" | "pointerleave") =>
  list(element).dispatchEvent(new dom.Event(type));

const sessions = (count: number) => Array.from({ length: count }, (_, n) => idOf(n));

const many = (count: number, ...plugins: ReadonlyArray<ReturnType<typeof plugin>>) =>
  Effect.provideService(
    Effect.gen(function* () {
      dom.localStorage.clear();
      yield* TestClockAt;
      const daemon = yield* daemonDouble;
      yield* daemon.set.workspaces([demo]);
      yield* daemon.set.members(demo.id, sessions(count));
      yield* daemon.set.titles(sessions(count).map(titled));
      yield* daemon.set.states(ranked(count));
      const element = yield* show(daemon.layer);
      yield* settled(() => titlesOf(element).length > 0);
      return { daemon, element };
    }),
    Plugins,
    loadedWith(...plugins),
  );

import * as TestClock from "effect/testing/TestClock";
const TestClockAt = TestClock.setTime(NOW);

describe("a group that holds many sessions", () => {
  it.effect("draws five and the rest behind a button that shows them and hides them again", () =>
    Effect.gen(function* () {
      const { element } = yield* many(12);
      expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4));
      expect(moreOf(element)).toBe("Show 7 more");
      click(element, "[data-more]");
      yield* settled(() => titlesOf(element).length === 12);
      expect(moreOf(element)).toBe("Show less");
      click(element, "[data-more]");
      yield* settled(() => titlesOf(element).length === 5);
      expect(moreOf(element)).toBe("Show 7 more");
    }).pipe(Effect.scoped),
  );

  it.effect("has no button when nothing is hidden", () =>
    Effect.gen(function* () {
      const { element } = yield* many(5);
      expect(titlesOf(element)).toHaveLength(5);
      expect(moreOf(element)).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("draws a session with a mark in its place beyond the fifth, and counts the rest", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(12);
      yield* daemon.set.unread([marked(8, "unread"), marked(10, "needs you")]);
      yield* settled(() => titlesOf(element).length === 7);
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
      yield* settled(() => titlesOf(element).length === 6);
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
        yield* settled(() => titlesOf(element).length === 10);
        expect(heading(element)?.getAttribute("aria-expanded")).toBe("true");
        click(element, "h2 button");
        yield* settled(() => heading(element)?.getAttribute("aria-expanded") === "false");
        expect(titlesOf(element)).toStrictEqual([]);
        expect(spoken(heading(element))).toBe("demo 1 Needs you 1 Failed 2 Unread 1 Running");

        const again = yield* show(daemon.layer);
        yield* settled(() => spoken(heading(again))?.includes("2 Unread") === true);
        expect(heading(again)?.getAttribute("aria-expanded")).toBe("false");

        click(element, "h2 button");
        yield* settled(() => heading(element)?.getAttribute("aria-expanded") === "true");
        expect(titlesOf(element)).toHaveLength(10);
        expect(heading(element)?.textContent).toBe("demo");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ignores what the device holds that is not a list of ids, and a group that is gone",
    () =>
      Effect.gen(function* () {
        const { element } = yield* many(3);
        expect(heading(element)?.getAttribute("aria-expanded")).toBe("true");
        dom.localStorage.setItem("pico/workspaces-ui/collapsed", '{"no":1}');
        const again = yield* show((yield* daemonDouble).layer);
        yield* settled(() => again.querySelector("p") !== null || heading(again) !== null);
        dom.localStorage.setItem("pico/workspaces-ui/collapsed", '["a-group-that-is-gone"]');
        const third = yield* many(3);
        expect(heading(third.element)?.getAttribute("aria-expanded")).toBe("true");
      }).pipe(Effect.scoped),
  );
});

describe("the rows drawn while the pointer is on the list", () => {
  it.effect(
    "does not take in a folded session that gets a mark, and does when the pointer leaves",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* many(12);
        pointer(element, "pointerenter");
        yield* daemon.set.unread([marked(8, "unread")]);
        yield* settled(() => false, 20);
        expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4));
        expect(moreOf(element)).toBe("Show 7 more");
        pointer(element, "pointerleave");
        yield* settled(() => titlesOf(element).length === 6);
        expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4, 8));
      }).pipe(Effect.scoped),
  );

  it.effect("does not take in a folded session that climbs into the first five", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(12);
      pointer(element, "pointerenter");
      yield* daemon.set.states([ended(9, 0), ...ranked(12).filter((_, n) => n !== 9)]);
      yield* settled(() => false, 20);
      expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4));
      pointer(element, "pointerleave");
      yield* settled(() => titlesOf(element)[0] === names(9)[0]);
      expect(titlesOf(element)).toStrictEqual(names(9, 0, 1, 2, 3));
    }).pipe(Effect.scoped),
  );

  it.effect("keeps a row drawn when its mark clears", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(12);
      yield* daemon.set.unread([marked(8, "unread")]);
      yield* settled(() => titlesOf(element).length === 6);
      pointer(element, "pointerenter");
      yield* daemon.set.unread([]);
      yield* settled(() => false, 20);
      expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4, 8));
      pointer(element, "pointerleave");
      yield* settled(() => titlesOf(element).length === 5);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a row drawn when a new session pushes it to sixth place, and draws the new one at once",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* many(12);
        pointer(element, "pointerenter");
        yield* daemon.set.members(demo.id, sessions(13));
        yield* daemon.set.titles(sessions(13).map(titled));
        yield* daemon.set.states([ended(12, 0), ...ranked(12)]);
        yield* settled(() => titlesOf(element).length === 6);
        expect(titlesOf(element)).toStrictEqual(names(12, 0, 1, 2, 3, 4));
        expect(moreOf(element)).toBe("Show 7 more");
      }).pipe(Effect.scoped),
  );

  it.effect("applies a click on the button at once, and works that group out anew", () =>
    Effect.gen(function* () {
      const { element } = yield* many(12);
      pointer(element, "pointerenter");
      click(element, "[data-more]");
      yield* settled(() => titlesOf(element).length === 12);
      click(element, "[data-more]");
      yield* settled(() => titlesOf(element).length === 5);
      expect(moreOf(element)).toBe("Show 7 more");
    }).pipe(Effect.scoped),
  );

  it.effect("lets no folded row climb in to fill the place of an archived one", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(12);
      pointer(element, "pointerenter");
      yield* daemon.set.states([
        ...ranked(12).filter((_, n) => n !== 1),
        ended(1, 2 * minute, true),
      ]);
      yield* settled(() => titlesOf(element).length === 4);
      expect(titlesOf(element)).toStrictEqual(names(0, 2, 3, 4));
      expect(moreOf(element)).toBe("Show 7 more");
      pointer(element, "pointerleave");
      yield* settled(() => titlesOf(element).length === 5);
      expect(titlesOf(element)).toStrictEqual(names(0, 2, 3, 4, 5));
    }).pipe(Effect.scoped),
  );

  it.effect("updates the counts in a collapsed heading", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(12);
      click(element, "h2 button");
      yield* settled(() => heading(element)?.getAttribute("aria-expanded") === "false");
      pointer(element, "pointerenter");
      yield* daemon.set.unread([marked(9, "unread")]);
      yield* settled(() => spoken(heading(element)) === "demo 1 Unread");
      expect(spoken(heading(element))).toBe("demo 1 Unread");
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the button when the rows it hides all go, and says Show more", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(7);
      pointer(element, "pointerenter");
      yield* daemon.set.states([
        ...ranked(5),
        ended(5, 6 * minute, true),
        ended(6, 7 * minute, true),
      ]);
      yield* settled(() => moreOf(element) === "Show more");
      expect(moreOf(element)).toBe("Show more");
      pointer(element, "pointerleave");
      yield* settled(() => moreOf(element) === null);
    }).pipe(Effect.scoped),
  );
});

describe("a new session begun in a collapsed group", () => {
  it.effect("opens the group once, and a draft that was there at the start does not", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(3);
      yield* daemon.drafts.begin(idOf(15), demo.id);
      yield* daemon.drafts.update(idOf(15), (draft) => ({ ...draft, text: "a" }));
      yield* settled(() => element.querySelectorAll("li").length === 4);
      click(element, "h2 button");
      yield* settled(() => heading(element)?.getAttribute("aria-expanded") === "false");
      const again = yield* show(daemon.layer);
      yield* settled(() => heading(again) !== null);
      expect(heading(again)?.getAttribute("aria-expanded")).toBe("false");
      yield* daemon.drafts.begin(idOf(16), demo.id);
      yield* daemon.drafts.update(idOf(16), (draft) => ({ ...draft, text: "b" }));
      yield* settled(() => heading(element)?.getAttribute("aria-expanded") === "true");
      click(element, "h2 button");
      yield* settled(() => heading(element)?.getAttribute("aria-expanded") === "false");
      yield* settled(() => false, 20);
      expect(heading(element)?.getAttribute("aria-expanded")).toBe("false");
    }).pipe(Effect.scoped),
  );
});

const tabOf = (n: number) => ({
  feature: "pico/conversation-ui/conversation",
  props: { session: idOf(n) },
});

describe("the open session in a group", () => {
  it.effect("is drawn in its place beyond the fifth", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(12);
      yield* daemon.set.tabs([tabOf(9)]);
      yield* settled(() => titlesOf(element).length === 6);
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
        yield* settled(() => titlesOf(element).length === 6);
        expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4, 9));
        yield* daemon.set.tabs([tabOf(1)]);
        yield* settled(
          () =>
            element
              .querySelector(`[title$="${idOf(1)}"] > button`)
              ?.getAttribute("aria-current") === "true",
        );
        expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4, 9));
        pointer(element, "pointerleave");
        yield* settled(() => !titlesOf(element).includes("Title 9"));
        expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4, 11));
      }).pipe(Effect.scoped),
  );

  it.effect("leaves a collapsed group at its heading", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(12);
      click(element, "h2 button");
      yield* settled(() => heading(element)?.getAttribute("aria-expanded") === "false");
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
        yield* settled(() => heading(element)?.getAttribute("aria-expanded") === "false");
        expect(heading(element)?.getAttribute("aria-expanded")).toBe("false");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not fold while the menu of the heading is open, as the click after a long press",
    () =>
      Effect.gen(function* () {
        const { element } = yield* many(3);
        rightClick(element, "section > div");
        yield* settled(() => element.querySelector('[role="menu"]') !== null);
        click(element, "h2 button");
        yield* settled(() => false, 20);
        expect(heading(element)?.getAttribute("aria-expanded")).toBe("true");
      }).pipe(Effect.scoped),
  );
});

const twoGroups = (...plugins: ReadonlyArray<ReturnType<typeof plugin>>) =>
  Effect.provideService(
    Effect.gen(function* () {
      dom.localStorage.clear();
      yield* TestClockAt;
      const daemon = yield* daemonDouble;
      yield* daemon.set.workspaces([demo, site]);
      yield* daemon.set.members(demo.id, sessions(10));
      yield* daemon.set.members(site.id, [10, 11, 12, 13, 14, 15, 16, 17].map(idOf));
      yield* daemon.set.titles(sessions(18).map(titled));
      yield* daemon.set.states(ranked(18));
      const element = yield* show(daemon.layer);
      yield* settled(() => titlesOf(element).length === 10);
      return { daemon, element };
    }),
    Plugins,
    loadedWith(...plugins),
  );

const focusIn = (element: DomElement, selector: string, type: "focusin" | "focusout") => {
  const target = element.querySelector(selector);
  if (target === null) throw new Error(`nothing matches ${selector}`);
  target.dispatchEvent(new dom.FocusEvent(type, { bubbles: true }));
};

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
      yield* settled(() => element.querySelectorAll("section li").length === 7);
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
        yield* settled(() => titlesOf(element).length === 6);
        focusIn(element, `[title$="${idOf(8)}"] > button`, "focusin");
        yield* daemon.set.unread([]);
        yield* settled(() => false, 20);
        expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4, 8));
        focusIn(element, `[title$="${idOf(8)}"] > button`, "focusout");
        yield* settled(() => titlesOf(element).length === 5);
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
      yield* settled(() => titlesOf(element).length === 5 && moreOf(element) === "Show more");
      focusIn(element, "[data-more]", "focusout");
      yield* settled(() => moreOf(element) === null);
    }).pipe(Effect.scoped),
  );
});

describe("a click on the button of one group while the pointer is on the list", () => {
  it.effect("works that group out anew and leaves the other groups as they are held", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* twoGroups();
      pointer(element, "pointerenter");
      yield* daemon.set.unread([marked(9, "unread"), marked(17, "unread")]);
      yield* settled(() => false, 20);
      expect(titlesOf(element)).toHaveLength(10);
      click(element, `[data-more="${demo.id}"]`);
      yield* settled(() => titlesOf(element).length === 15);
      click(element, `[data-more="${demo.id}"]`);
      yield* settled(() => titlesOf(element).length === 11);
      expect(titlesOf(element)).toContain(names(9)[0]);
      expect(titlesOf(element)).not.toContain(names(17)[0]);
      pointer(element, "pointerleave");
      yield* settled(() => titlesOf(element).length === 12);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a drawn session drawn when its group goes and a handler lists it in another",
    () =>
      Effect.gen(function* () {
        let merged = false;
        const { daemon, element } = yield* twoGroups(
          plugin(
            "acme/merge-ui",
            extend((all) =>
              merged && all[0] !== undefined
                ? [{ ...all[0], sessions: all.flatMap((each) => each.sessions) }]
                : all,
            ),
          ),
        );
        pointer(element, "pointerenter");
        merged = true;
        yield* daemon.set.states(
          ranked(18).map((each) => ({ ...each, lastMessage: each.lastMessage - 1 })),
        );
        yield* settled(() => element.querySelectorAll("section").length === 1);
        expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4, 10, 11, 12, 13, 14));
      }).pipe(Effect.scoped),
  );
});
