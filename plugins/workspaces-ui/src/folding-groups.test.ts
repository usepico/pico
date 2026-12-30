// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { Element as DomElement } from "happy-dom";
import { click, titled, menuLabels, pick, rightClick, settled } from "../test/tree.ts";
import { demo } from "../test/menus.ts";
import { extend, plugin } from "../test/groups.ts";
import {
  dom,
  ended,
  idOf,
  many,
  marked,
  minute,
  moreOf,
  names,
  outOfView,
  pillOf,
  site,
  pointer,
  ranked,
  sessions,
  titlesOf,
  twoGroups,
  reached,
} from "../test/folding.ts";

const needsYou = plugin(
  "acme/needs-ui",
  extend((all) => {
    const asking = all.flatMap(({ sessions }) =>
      sessions.filter(({ mark }) => mark === "needs you"),
    );
    return asking.length === 0
      ? all
      : [
          { id: "acme/needs-ui/asking", title: "Needs you", sessions: asking },
          ...all.map((group) => ({
            ...group,
            sessions: group.sessions.filter(({ mark }) => mark !== "needs you"),
          })),
        ];
  }),
);

const sections = (element: DomElement) => element.querySelectorAll("section").length;

describe("a held list, with a group that exists only while sessions ask", () => {
  it.effect(
    "draws no group that comes in while the pointer is on the list, and none that goes",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* many(8, needsYou);
        pointer(element, "pointerenter");
        for (const unread of [[marked(2, "needs you")], [], [marked(3, "needs you")], []]) {
          yield* daemon.set.unread(unread);
          yield* settled(() => false, 20);
          expect(sections(element)).toBe(1);
          expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4));
        }
        yield* daemon.set.unread([marked(2, "needs you")]);
        pointer(element, "pointerleave");
        yield* reached(() => sections(element) === 2);
        expect(titlesOf(element)).toStrictEqual(names(2, 0, 1, 3, 4, 5));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a group drawn at the enter after it goes, while its sessions are listed elsewhere",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* many(8, needsYou);
        yield* daemon.set.unread([marked(2, "needs you")]);
        yield* reached(() => sections(element) === 2);
        pointer(element, "pointerenter");
        yield* daemon.set.unread([]);
        yield* settled(() => false, 20);
        expect(sections(element)).toBe(2);
        expect([...element.querySelectorAll("h2")].map((each) => each.textContent)).toStrictEqual([
          "Needs you",
          "demo",
        ]);
        expect(titlesOf(element)).toStrictEqual(names(2, 0, 1, 3, 4, 5));
        pointer(element, "pointerleave");
        yield* reached(() => sections(element) === 1);
      }).pipe(Effect.scoped),
  );

  it.effect("draws no folded row of a merged group in an open group", () =>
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
      click(element, "button[data-more]");
      yield* reached(() => titlesOf(element).length === 15);
      pointer(element, "pointerenter");
      merged = true;
      yield* daemon.set.states(
        ranked(18).map((each) => ({ ...each, lastMessage: each.lastMessage - 1 })),
      );
      yield* settled(() => false, 20);
      expect(titlesOf(element)).toStrictEqual(
        names(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14),
      );
    }).pipe(Effect.scoped),
  );
});

describe("a group that is new while the pointer is on the list", () => {
  it.effect("is drawn at once when it has no session, a new workspace", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(3);
      pointer(element, "pointerenter");
      yield* daemon.set.workspaces([demo, site]);
      yield* reached(() => sections(element) === 2);
      expect(sections(element)).toBe(2);
    }).pipe(Effect.scoped),
  );

  it.effect("is drawn at once when it holds a session that is new to pico", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(3);
      pointer(element, "pointerenter");
      yield* daemon.set.workspaces([demo, site]);
      yield* daemon.set.members(site.id, [idOf(10)]);
      yield* daemon.set.titles([...sessions(3), idOf(10)].map(titled));
      yield* daemon.set.states([...ranked(3), ended(10, minute)]);
      yield* reached(() => titlesOf(element).length === 4);
      expect(sections(element)).toBe(2);
    }).pipe(Effect.scoped),
  );
});

describe("the menu of a held heading", () => {
  it.effect("does no harm when its workspace is gone before an entry is picked", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* twoGroups();
      pointer(element, "pointerenter");
      rightClick(element, "section:nth-of-type(2) h2 button");
      yield* reached(() => menuLabels(element).length > 0);
      yield* daemon.set.workspaces([demo]);
      yield* reached(() => sections(element) === 1);
      pick(element, "Archive");
      yield* settled(() => false, 20);
      expect(sections(element)).toBe(1);
      expect(element.querySelector("[role=alert]")).toBeNull();
    }).pipe(Effect.scoped),
  );
});

describe("the button of a held group", () => {
  it.effect("stays after it was clicked, until the pointer leaves", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(7);
      pointer(element, "pointerenter");
      yield* daemon.set.states([
        ...ranked(5),
        ended(5, 6 * minute, true),
        ended(6, 7 * minute, true),
      ]);
      yield* reached(() => moreOf(element) === "Show more");
      click(element, "button[data-more]");
      yield* settled(() => false, 20);
      expect(moreOf(element)).toBe("Show less");
      pointer(element, "pointerleave");
      yield* reached(() => moreOf(element) === null);
    }).pipe(Effect.scoped),
  );
});

describe("the pill that has the focus", () => {
  it.effect("gives the focus to the heading when no session is left", () =>
    Effect.gen(function* () {
      yield* outOfView(false);
      const { daemon, element } = yield* many(6);
      yield* daemon.set.unread([marked(5, "needs you")]);
      yield* reached(() => pillOf(element) !== null);
      (pillOf(element) as unknown as HTMLElement).focus();
      yield* daemon.set.states(ranked(6).map((each) => ({ ...each, archived: true })));
      yield* reached(() => pillOf(element) === null);
      yield* reached(() => dom.document.activeElement?.closest("h2") != null);
      expect(dom.document.activeElement?.closest("h2")).not.toBeNull();
    }).pipe(Effect.scoped),
  );
});

describe("the focus on a heading or a row that a handler takes away", () => {
  const focusOn = (element: DomElement, selector: string) =>
    (element.querySelector(selector) as unknown as HTMLElement).focus();
  const headingsOf = (element: DomElement) =>
    [...element.querySelectorAll("h2")].map((each) => each.textContent);

  it.effect("goes to the heading after the one whose group is gone, else the one before", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(8, needsYou);
      yield* daemon.set.unread([marked(2, "needs you")]);
      yield* reached(() => sections(element) === 2);
      expect(headingsOf(element)).toStrictEqual(["Needs you", "demo"]);
      focusOn(element, "section:nth-of-type(1) h2 button");
      yield* daemon.set.unread([]);
      yield* reached(() => sections(element) === 1);
      yield* reached(() => dom.document.activeElement?.closest("h2") != null);
      expect(dom.document.activeElement?.closest("h2")?.textContent).toBe("demo");
    }).pipe(Effect.scoped),
  );

  it.effect("goes to the heading before the one whose group is gone, when none is after", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* twoGroups();
      focusOn(element, "section:nth-of-type(2) h2 button");
      yield* daemon.set.workspaces([demo]);
      yield* reached(() => sections(element) === 1);
      yield* reached(() => dom.document.activeElement?.closest("h2") != null);
      expect(dom.document.activeElement?.closest("h2")?.textContent).toBe("demo");
    }).pipe(Effect.scoped),
  );

  it.effect("goes to the heading after a heading that goes, with one before it too", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* twoGroups(needsYou);
      yield* daemon.set.unread([marked(12, "needs you")]);
      yield* reached(() => headingsOf(element).join() === "Needs you,demo,site");
      focusOn(element, "section:nth-of-type(2) h2 button");
      yield* daemon.set.workspaces([site]);
      yield* reached(() => headingsOf(element).includes("demo") === false);
      yield* reached(() => dom.document.activeElement?.closest("h2") != null);
      expect(dom.document.activeElement?.closest("h2")?.textContent).toBe("site");
    }).pipe(Effect.scoped),
  );

  it.effect("goes to the heading of the collapsed group that a handler moves the session to", () =>
    Effect.gen(function* () {
      let moved = false;
      const { daemon, element } = yield* many(
        8,
        plugin(
          "acme/away-ui",
          extend((all) =>
            all.flatMap((group) => {
              const away = group.sessions.filter(({ id }) => id === idOf(2));
              return !moved || away.length === 0
                ? [group]
                : [
                    { ...group, sessions: group.sessions.filter(({ id }) => id !== idOf(2)) },
                    { id: "acme/away-ui/away", title: "Away", sessions: away },
                  ];
            }),
          ),
        ),
      );
      const bump = (by: number) =>
        daemon.set.states(
          ranked(8).map((each) => ({ ...each, lastMessage: each.lastMessage - by })),
        );
      moved = true;
      yield* bump(1);
      yield* reached(() => sections(element) === 2);
      click(element, "section:nth-of-type(2) h2 button");
      yield* reached(() => titlesOf(element).length === 5);
      moved = false;
      yield* bump(2);
      yield* reached(() => sections(element) === 1);
      focusOn(element, `[title$="${idOf(2)}"] > button`);
      moved = true;
      yield* bump(3);
      yield* reached(() => sections(element) === 2);
      yield* reached(() => dom.document.activeElement?.closest("h2") != null);
      expect(dom.document.activeElement?.closest("h2")?.textContent).toBe("Away");
    }).pipe(Effect.scoped),
  );
});
