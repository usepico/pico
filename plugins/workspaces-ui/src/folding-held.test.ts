// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { click, rightClick, settled, titled } from "../test/tree.ts";
import { extend, plugin } from "../test/groups.ts";
import { demo } from "../test/menus.ts";
import {
  dom,
  ended,
  focusIn,
  heading,
  idOf,
  keyDown,
  many,
  marked,
  menuLabelsOf,
  minute,
  moreOf,
  names,
  outOfView,
  pillOf,
  pointer,
  ranked,
  sessions,
  site,
  spoken,
  tabOf,
  titlesOf,
  twoGroups,
  reached,
  sectionsOf,
} from "../test/folding.ts";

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
        yield* reached(() => titlesOf(element).length === 6);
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
      yield* reached(() => titlesOf(element)[0] === names(9)[0]);
      expect(titlesOf(element)).toStrictEqual(names(9, 0, 1, 2, 3));
    }).pipe(Effect.scoped),
  );

  it.effect("keeps a row drawn when its mark clears", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(12);
      yield* daemon.set.unread([marked(8, "unread")]);
      yield* reached(() => titlesOf(element).length === 6);
      pointer(element, "pointerenter");
      yield* daemon.set.unread([]);
      yield* settled(() => false, 20);
      expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4, 8));
      pointer(element, "pointerleave");
      yield* reached(() => titlesOf(element).length === 5);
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
        yield* reached(() => titlesOf(element).length === 6);
        expect(titlesOf(element)).toStrictEqual(names(12, 0, 1, 2, 3, 4));
        expect(moreOf(element)).toBe("Show 7 more");
      }).pipe(Effect.scoped),
  );

  it.effect("applies a click on the button at once, and works that group out anew", () =>
    Effect.gen(function* () {
      const { element } = yield* many(12);
      pointer(element, "pointerenter");
      click(element, "[data-more]");
      yield* reached(() => titlesOf(element).length === 12);
      click(element, "[data-more]");
      yield* reached(() => titlesOf(element).length === 5);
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
      yield* reached(() => titlesOf(element).length === 4);
      expect(titlesOf(element)).toStrictEqual(names(0, 2, 3, 4));
      expect(moreOf(element)).toBe("Show 7 more");
      pointer(element, "pointerleave");
      yield* reached(() => titlesOf(element).length === 5);
      expect(titlesOf(element)).toStrictEqual(names(0, 2, 3, 4, 5));
    }).pipe(Effect.scoped),
  );

  it.effect("updates the counts in a collapsed heading", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(12);
      click(element, "h2 button");
      yield* reached(() => heading(element)?.getAttribute("aria-expanded") === "false");
      pointer(element, "pointerenter");
      yield* daemon.set.unread([marked(9, "unread")]);
      yield* reached(() => spoken(heading(element)) === "demo 1 Unread");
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
      yield* reached(() => moreOf(element) === "Show more");
      expect(moreOf(element)).toBe("Show more");
      pointer(element, "pointerleave");
      yield* reached(() => moreOf(element) === null);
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
      yield* reached(() => titlesOf(element).length === 15);
      click(element, `[data-more="${demo.id}"]`);
      yield* reached(() => titlesOf(element).length === 11);
      expect(titlesOf(element)).toContain(names(9)[0]);
      expect(titlesOf(element)).not.toContain(names(17)[0]);
      pointer(element, "pointerleave");
      yield* reached(() => titlesOf(element).length === 12);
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
        yield* settled(() => false, 20);
        expect(sectionsOf(element)).toStrictEqual([
          { heading: "demo", rows: names(0, 1, 2, 3, 4) },
          { heading: "site", rows: names(10, 11, 12, 13, 14) },
        ]);
      }).pipe(Effect.scoped),
  );
});

describe("a held list whose groups change under it", () => {
  it.effect(
    "draws a session a handler moved out of its group when it is opened, and keeps it when another session is",
    () =>
      Effect.gen(function* () {
        let moved = false;
        const { daemon, element } = yield* many(
          12,
          plugin(
            "acme/move-ui",
            extend((all) => {
              const [first] = all;
              const away = first?.sessions.find(({ id }) => id === idOf(9));
              return !moved || first === undefined || away === undefined
                ? all
                : [
                    { ...first, sessions: first.sessions.filter(({ id }) => id !== idOf(9)) },
                    { id: "acme/move-ui/away", title: "Away", sessions: [away] },
                  ];
            }),
          ),
        );
        pointer(element, "pointerenter");
        moved = true;
        yield* daemon.set.states(
          ranked(12).map((each) => ({ ...each, lastMessage: each.lastMessage - 1 })),
        );
        yield* settled(() => false, 20);
        expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4));
        yield* daemon.set.tabs([tabOf(9)]);
        yield* reached(() => titlesOf(element).length === 6);
        yield* daemon.set.tabs([tabOf(1)]);
        yield* reached(
          () =>
            element
              .querySelector(`[title$="${idOf(1)}"] > button`)
              ?.getAttribute("aria-current") === "true",
        );
        expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4, 9));
      }).pipe(Effect.scoped),
  );

  it.effect("brings a group back with the rows it drew, not all its sessions", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* twoGroups();
      pointer(element, "pointerenter");
      yield* daemon.set.workspaces([demo]);
      yield* reached(() => element.querySelectorAll("section").length === 1);
      yield* daemon.set.workspaces([demo, site]);
      yield* reached(() => element.querySelectorAll("section").length === 2);
      yield* settled(() => false, 20);
      expect(titlesOf(element)).toHaveLength(10);
      expect(moreOf(element)).toBe("Show 5 more");
      pointer(element, "pointerleave");
    }).pipe(Effect.scoped),
  );

  it.effect("draws a session once when its group is merged away while held and comes back", () =>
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
      const bump = (by: number) =>
        daemon.set.states(
          ranked(18).map((each) => ({ ...each, lastMessage: each.lastMessage - by })),
        );
      pointer(element, "pointerenter");
      merged = true;
      yield* bump(1);
      yield* settled(() => false, 20);
      const both = [
        { heading: "demo", rows: names(0, 1, 2, 3, 4) },
        { heading: "site", rows: names(10, 11, 12, 13, 14) },
      ];
      expect(sectionsOf(element)).toStrictEqual(both);
      merged = false;
      yield* bump(2);
      yield* settled(() => false, 20);
      expect(sectionsOf(element)).toStrictEqual(both);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps a session folded that leaves the list and returns", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(12);
      pointer(element, "pointerenter");
      yield* daemon.set.states([
        ...ranked(12).filter((_, n) => n !== 9),
        ended(9, 10 * minute, true),
      ]);
      yield* settled(() => false, 20);
      yield* daemon.set.states(ranked(12));
      yield* settled(() => false, 20);
      expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the button of a group whose sessions all go, held or with the focus, and drops it after",
    () =>
      Effect.gen(function* () {
        const gone = ranked(7).map((each) => ({ ...each, archived: true }));
        const held = yield* many(7);
        pointer(held.element, "pointerenter");
        yield* held.daemon.set.states(gone);
        yield* reached(() => titlesOf(held.element).length === 0);
        expect(moreOf(held.element)).toBe("Show more");
        pointer(held.element, "pointerleave");
        yield* reached(() => moreOf(held.element) === null);
        expect(held.element.querySelector("section p")?.textContent).toBe("No sessions");

        const focused = yield* many(7);
        focusIn(focused.element, "[data-more]", "focusin");
        yield* focused.daemon.set.states(gone);
        yield* reached(() => titlesOf(focused.element).length === 0);
        expect(moreOf(focused.element)).toBe("Show more");
      }).pipe(Effect.scoped),
  );

  it.effect("applies an archive by the button of a row, and its Undo, with the rest held", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(12);
      const states = ranked(12).map((each) => ({ ...each }));
      daemon.answer("pico/loop/archive", (input) =>
        Effect.gen(function* () {
          for (const row of states)
            if (row.session === input["session"]) row.archived = input["archived"] === true;
          yield* daemon.set.states(states);
          return { _tag: "Archived", session: String(input["session"]), seq: 1 };
        }),
      );
      pointer(element, "pointerenter");
      click(element, `button[aria-label="Archive Title 1"]`);
      yield* reached(() => titlesOf(element).length === 4);
      expect(titlesOf(element)).toStrictEqual(names(0, 2, 3, 4));
      expect(moreOf(element)).toBe("Show 7 more");
      yield* reached(() => element.querySelector("nav > div > button")?.textContent === "Undo");
      click(element, "nav > div > button");
      yield* reached(() => titlesOf(element).length === 5);
      expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4));
    }).pipe(Effect.scoped),
  );
});

describe("a click on a heading, twice before the folds are read again", () => {
  it.effect("flips the group twice", () =>
    Effect.gen(function* () {
      const { element } = yield* many(3);
      click(element, "h2 button");
      click(element, "h2 button");
      yield* settled(() => false, 20);
      expect(heading(element)?.getAttribute("aria-expanded")).toBe("true");
      click(element, "h2 button");
      yield* reached(() => heading(element)?.getAttribute("aria-expanded") === "false");
    }).pipe(Effect.scoped),
  );
});

describe("the menu of a heading", () => {
  it.effect("opens at a right click and at the Menu key on its button", () =>
    Effect.gen(function* () {
      const { element } = yield* many(3);
      rightClick(element, "h2 button");
      yield* reached(() => menuLabelsOf(element).length > 0);
      expect(menuLabelsOf(element)).toStrictEqual(["Rename", "Change folder…", "Archive"]);
      expect(heading(element)?.getAttribute("aria-expanded")).toBe("true");
    }).pipe(Effect.scoped),
  );

  it.effect("opens at the Menu key", () =>
    Effect.gen(function* () {
      const { element } = yield* many(3);
      keyDown(element, "h2 button", "ContextMenu");
      yield* reached(() => menuLabelsOf(element).length > 0);
      expect(menuLabelsOf(element)).toStrictEqual(["Rename", "Change folder…", "Archive"]);
    }).pipe(Effect.scoped),
  );
});

describe("the pill for a session that needs the user", () => {
  it.effect("goes when the session is answered, and the focus on it goes to the row", () =>
    Effect.gen(function* () {
      yield* outOfView(false);
      const { daemon, element } = yield* many(12);
      yield* daemon.set.unread([marked(8, "needs you")]);
      yield* reached(() => pillOf(element) !== null);
      expect(pillOf(element)?.textContent).toContain("Needs you");
      const button = pillOf(element) as unknown as HTMLElement;
      button.focus();
      yield* daemon.set.unread([]);
      yield* reached(() => pillOf(element) === null);
      yield* reached(() => dom.document.activeElement?.hasAttribute("data-session") === true);
      expect(dom.document.activeElement?.hasAttribute("data-session")).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect("scrolls to the row with an animation, and without one under reduced motion", () =>
    Effect.gen(function* () {
      for (const reduced of [false, true]) {
        const scroll = yield* outOfView(reduced);
        const { daemon, element } = yield* many(12);
        yield* daemon.set.unread([marked(8, "needs you")]);
        yield* reached(() => pillOf(element) !== null);
        click(element, "button[data-pill]");
        expect(scroll).toStrictEqual([{ block: "center", behavior: reduced ? "auto" : "smooth" }]);
      }
    }).pipe(Effect.scoped),
  );
});
