// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import type { Element as DomElement, Window } from "happy-dom";
import type { Group, Listed } from "./api.ts";
import {
  click,
  daemonDouble,
  Device,
  newDevice,
  Plugins,
  sessionId,
  settled,
  show,
  titled,
  workspace,
} from "../test/tree.ts";
import { extend, loadedWith, plugin } from "../test/groups.ts";
import { demo, rowOf, s0, s1 } from "../test/menus.ts";

const dom = globalThis as unknown as Window;
const s2 = sessionId(2);
const s3 = sessionId(3);

const hour = 3_600_000;
const minute = 60_000;
const NOW = Date.UTC(2026, 0, 15, 12, 0, 0);
const ended = (session: typeof s0, ago: number) => ({
  session,
  running: false,
  needsUser: false,
  lastMessage: NOW - ago,
});

// Each row as its title and the text of its slot.
const rowsOf = (element: DomElement) =>
  [...element.querySelectorAll("[data-own]")].map((own) => own.textContent);

const withSessions = Effect.gen(function* () {
  yield* TestClock.setTime(NOW);
  const daemon = yield* daemonDouble;
  yield* daemon.set.workspaces([demo]);
  yield* daemon.set.members(demo.id, [s0, s1]);
  yield* daemon.set.titles([titled(s0), titled(s1)]);
  yield* daemon.set.states([ended(s0, 3 * hour), ended(s1, 1 * hour)]);
  const element = yield* show(daemon.layer);
  yield* settled(() => rowsOf(element).length === 2);
  return { daemon, element };
});

const list = (element: DomElement) => {
  const found = element.querySelector("nav > div > section")?.parentElement;
  if (found === null || found === undefined) throw new Error("no list");
  return found;
};

const pointer = (target: DomElement, type: "pointerenter" | "pointerleave") =>
  target.dispatchEvent(new dom.Event(type));

describe("a session row", () => {
  it.effect(
    "shows the time of the last message at the end of the title, newest message first, and the line of the tooltip",
    () =>
      Effect.gen(function* () {
        const { element } = yield* withSessions;
        expect(rowsOf(element)).toStrictEqual(["Title 11h", "Title 03h"]);
        expect(element.querySelector(rowOf(1))?.getAttribute("title")).toBe(
          `Title 1\nLast message 1h ago\n${s1}`,
        );
        const button = element.querySelector(`${rowOf(1)} > button`);
        expect([
          button?.hasAttribute("title"),
          button?.getAttribute("aria-description"),
        ]).toStrictEqual([false, "Last message 1h ago"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "moves a session above the others when it has a newer message, and shows a session with none by its creation time",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* withSessions;
        yield* daemon.set.states([ended(s0, 5 * minute), ended(s1, 1 * hour)]);
        yield* settled(() => rowsOf(element)[0] === "Title 05m");
        expect(rowsOf(element)).toStrictEqual(["Title 05m", "Title 11h"]);
        yield* daemon.set.states([
          { session: s0, running: false, needsUser: false },
          ended(s1, 1 * hour),
        ]);
        yield* settled(() => rowsOf(element)[0] === "Title 11h");
        expect(rowsOf(element)).toStrictEqual(["Title 11h", "Title 02w"]);
      }).pipe(Effect.scoped),
  );

  it.effect("draws no time before the clock is there, so no row says now until it is", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const daemon = yield* daemonDouble;
      yield* daemon.set.workspaces([demo]);
      yield* daemon.set.members(demo.id, [s0, s1]);
      yield* daemon.set.titles([titled(s0), titled(s1)]);
      yield* daemon.set.states([ended(s0, 3 * hour), ended(s1, 1 * hour)]);
      const seen: Array<ReadonlyArray<string | null>> = [];
      const shown = yield* show(daemon.layer);
      const watcher = new dom.MutationObserver(() => seen.push(rowsOf(shown)));
      watcher.observe(shown, { childList: true, subtree: true, characterData: true });
      yield* Effect.addFinalizer(() => Effect.sync(() => watcher.disconnect()));
      yield* settled(() => rowsOf(shown).includes("Title 03h"));
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.flat().filter((text) => text?.endsWith("now"))).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("shows the mark instead of the time, and the time again once the reply is read", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* withSessions;
      yield* daemon.set.unread([{ session: s0, mark: "unread", readThrough: 0 }]);
      yield* settled(() => rowsOf(element)[1] === "Title 0");
      expect(rowsOf(element)).toStrictEqual(["Title 11h", "Title 0"]);
      expect(element.querySelector(rowOf(0))?.querySelector("button")?.textContent).toBe(
        "Title 0 Unread",
      );
      yield* daemon.set.unread([]);
      yield* settled(() => rowsOf(element)[1] === "Title 03h");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the order while the pointer is on the list, still shows new marks and rows, and settles when it leaves",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* withSessions;
        pointer(list(element), "pointerenter");
        yield* settled(() => false, 20);
        yield* daemon.set.states([ended(s0, 5 * minute), ended(s1, 1 * hour)]);
        yield* settled(() => rowsOf(element).includes("Title 05m"));
        expect(rowsOf(element)).toStrictEqual(["Title 11h", "Title 05m"]);

        yield* daemon.set.unread([{ session: s0, mark: "unread", readThrough: 0 }]);
        yield* settled(() => rowsOf(element)[1] === "Title 0");
        expect(rowsOf(element)).toStrictEqual(["Title 11h", "Title 0"]);

        yield* daemon.set.members(demo.id, [s0, s1, s2]);
        yield* daemon.set.titles([titled(s0), titled(s1), titled(s2)]);
        yield* daemon.set.states([
          ended(s0, 5 * minute),
          ended(s1, 1 * hour),
          ended(s2, 2 * minute),
        ]);
        yield* settled(() => rowsOf(element).length === 3);
        expect(rowsOf(element).map((text) => text?.slice(0, 7))).toStrictEqual([
          "Title 2",
          "Title 1",
          "Title 0",
        ]);

        pointer(list(element), "pointerleave");
        yield* settled(() => rowsOf(element)[1]?.startsWith("Title 0") === true);
        expect(rowsOf(element).map((text) => text?.slice(0, 7))).toStrictEqual([
          "Title 2",
          "Title 0",
          "Title 1",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "labels the floor of the age as now, minutes, hours, days and weeks, and says in the tooltip when the session last had a message",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW);
        const daemon = yield* daemonDouble;
        const second = 1000;
        const day = 24 * hour;
        const ages = [
          -5 * minute,
          59 * second,
          60 * second,
          59 * minute + 59 * second,
          hour,
          3 * hour + 59 * minute,
          day,
          6 * day + 23 * hour,
          7 * day,
          20 * day,
        ];
        const all = ages.map((_, n) => sessionId(n));
        yield* daemon.set.workspaces([demo]);
        yield* daemon.set.members(demo.id, all);
        yield* daemon.set.titles(all.map(titled));
        yield* daemon.set.states(all.map((id, n) => ended(id, ages[n] ?? 0)));
        const element = yield* show(daemon.layer);
        yield* settled(() => element.querySelector("[data-more]") !== null);
        click(element, "[data-more]");
        yield* settled(() => rowsOf(element).length === all.length);
        expect(rowsOf(element).map((text, n) => text?.slice(`Title ${n}`.length))).toStrictEqual([
          "now",
          "now",
          "1m",
          "59m",
          "1h",
          "3h",
          "1d",
          "6d",
          "1w",
          "2w",
        ]);
        const tip = (n: number) => element.querySelector(rowOf(n))?.getAttribute("title");
        expect(tip(1)).toBe(`Title 1\nLast message just now\n${all[1]}`);
        expect(tip(5)).toBe(`Title 5\nLast message 3h ago\n${all[5]}`);
        yield* daemon.set.states([]);
        yield* settled(() => tip(5)?.includes("Created") === true);
        expect(tip(5)).toMatch(/^Title 5\nCreated \d+w ago\n/u);
      }).pipe(Effect.scoped),
  );

  it.effect("follows the clock, a minute at a time, without a new list", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* withSessions;
      yield* daemon.set.states([ended(s0, 5 * minute), ended(s1, 1 * hour)]);
      yield* settled(() => rowsOf(element).includes("Title 05m"));
      yield* TestClock.adjust("3 minutes");
      yield* settled(() => rowsOf(element).includes("Title 08m"));
      expect(rowsOf(element)).toStrictEqual(["Title 08m", "Title 11h"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "gives the groups hook the time of the last message, or the creation time before the first",
    () =>
      Effect.gen(function* () {
        const seen: Array<ReadonlyArray<Pick<Listed, "id" | "created" | "lastMessage">>> = [];
        const daemon = yield* Effect.provideService(
          Effect.gen(function* () {
            yield* TestClock.setTime(NOW);
            const daemon = yield* daemonDouble;
            yield* daemon.set.workspaces([demo]);
            yield* daemon.set.members(demo.id, [s0, s1]);
            yield* daemon.set.titles([titled(s0), titled(s1)]);
            yield* daemon.set.states([
              ended(s0, 3 * hour),
              { session: s1, running: false, needsUser: false },
            ]);
            return daemon;
          }),
          Plugins,
          loadedWith(
            plugin(
              "acme/times-ui",
              extend((groups) => {
                seen.push(
                  groups
                    .flatMap((g) => g.sessions)
                    .map(({ id, created, lastMessage }) => ({ id, created, lastMessage })),
                );
                return groups;
              }),
            ),
          ),
        );
        const element = yield* show(daemon.layer);
        yield* settled(() => rowsOf(element).length === 2);
        const last = seen.at(-1);
        expect(last?.map(({ id, lastMessage }) => [id, lastMessage])).toStrictEqual([
          [s0, NOW - 3 * hour],
          [s1, last?.[1]?.created],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("shows the saved times and order at the next start while pico is away", () =>
    Effect.gen(function* () {
      const device = yield* newDevice;
      yield* Effect.gen(function* () {
        const { element } = yield* withSessions;
        yield* settled(() => false, 200);
        expect(rowsOf(element)).toStrictEqual(["Title 11h", "Title 03h"]);
      }).pipe(Effect.provideService(Device, device), Effect.scoped);
      const second = yield* Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.set.workspaces([demo]);
        yield* daemon.set.members(demo.id, [s0, s1]);
        yield* daemon.set.titles([titled(s0), titled(s1)]);
        return daemon;
      }).pipe(Effect.provideService(Device, device));
      yield* second.set.quiet(true);
      const element = yield* show(second.layer);
      yield* settled(() => rowsOf(element).length === 2);
      expect(rowsOf(element)).toStrictEqual(["Title 11h", "Title 03h"]);
    }).pipe(Effect.scoped),
  );
});

const sectionsOf = (element: DomElement) =>
  [...element.querySelectorAll("section")].map((section) => [
    section.querySelector("h2")?.textContent,
    ...[...section.querySelectorAll("[data-own]")].map((own) => own.textContent?.slice(0, 7)),
  ]);

describe("the order held while the pointer is on the list", () => {
  it.effect(
    "puts a session that was not drawn where the new order has it: after the nearest session before it that is drawn, or first",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* withSessions;
        yield* daemon.set.members(demo.id, [s0, s1, s2]);
        yield* daemon.set.titles([titled(s0), titled(s1), titled(s2)]);
        yield* daemon.set.states([
          ended(s0, 3 * hour),
          ended(s1, 1 * hour),
          { ...ended(s2, 2 * hour), archived: true },
        ]);
        yield* settled(() => rowsOf(element).length === 2);
        pointer(list(element), "pointerenter");
        yield* daemon.set.members(demo.id, [s0, s1, s2, s3]);
        yield* daemon.set.titles([titled(s0), titled(s1), titled(s2), titled(s3)]);
        yield* daemon.set.states([
          ended(s0, 3 * hour),
          ended(s1, 1 * hour),
          ended(s2, 2 * hour),
          ended(s3, 5 * minute),
        ]);
        yield* settled(() => rowsOf(element).length === 4);
        expect(rowsOf(element).map((text) => text?.slice(0, 7))).toStrictEqual([
          "Title 3",
          "Title 1",
          "Title 2",
          "Title 0",
        ]);
      }).pipe(Effect.scoped),
  );

  const titlesOf = (element: DomElement) => rowsOf(element).map((text) => text?.slice(0, 7));

  it.effect(
    "keeps the place of a session drawn after the pointer entered, when a message moves it",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* withSessions;
        pointer(list(element), "pointerenter");
        yield* daemon.set.members(demo.id, [s0, s1, s2]);
        yield* daemon.set.titles([titled(s0), titled(s1), titled(s2)]);
        yield* daemon.set.states([ended(s0, 3 * hour), ended(s1, 1 * hour), ended(s2, 5 * minute)]);
        yield* settled(() => rowsOf(element).length === 3);
        expect(titlesOf(element)).toStrictEqual(["Title 2", "Title 1", "Title 0"]);

        yield* daemon.set.states([ended(s0, 0), ended(s1, 1 * hour), ended(s2, 5 * minute)]);
        yield* settled(() => rowsOf(element).includes("Title 0now"));
        expect(titlesOf(element)).toStrictEqual(["Title 2", "Title 1", "Title 0"]);

        pointer(list(element), "pointerleave");
        yield* settled(() => titlesOf(element)[0] === "Title 0");
        expect(titlesOf(element)).toStrictEqual(["Title 0", "Title 2", "Title 1"]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the place of two sessions that came one after the other", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* withSessions;
      pointer(list(element), "pointerenter");
      yield* daemon.set.members(demo.id, [s0, s1, s2]);
      yield* daemon.set.titles([titled(s0), titled(s1), titled(s2)]);
      yield* daemon.set.states([ended(s0, 3 * hour), ended(s1, 1 * hour), ended(s2, 2 * hour)]);
      yield* settled(() => rowsOf(element).length === 3);
      expect(titlesOf(element)).toStrictEqual(["Title 1", "Title 2", "Title 0"]);

      yield* daemon.set.members(demo.id, [s0, s1, s2, s3]);
      yield* daemon.set.titles([titled(s0), titled(s1), titled(s2), titled(s3)]);
      yield* daemon.set.states([
        ended(s0, 3 * hour),
        ended(s1, 1 * hour),
        ended(s2, 2 * hour),
        ended(s3, 5 * minute),
      ]);
      yield* settled(() => rowsOf(element).length === 4);
      yield* daemon.set.states([
        ended(s0, 3 * hour),
        ended(s1, 1 * hour),
        ended(s2, 0),
        ended(s3, 5 * minute),
      ]);
      yield* settled(() => rowsOf(element).includes("Title 2now"));
      expect(titlesOf(element)).toStrictEqual(["Title 3", "Title 1", "Title 2", "Title 0"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "brings an archived session back where it was drawn, also after a new session came",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* withSessions;
        pointer(list(element), "pointerenter");
        yield* daemon.set.states([ended(s0, 3 * hour), { ...ended(s1, 1 * hour), archived: true }]);
        yield* settled(() => rowsOf(element).length === 1);
        yield* daemon.set.members(demo.id, [s0, s1, s2]);
        yield* daemon.set.titles([titled(s0), titled(s1), titled(s2)]);
        yield* daemon.set.states([
          ended(s0, 3 * hour),
          { ...ended(s1, 1 * hour), archived: true },
          ended(s2, 2 * hour),
        ]);
        yield* settled(() => rowsOf(element).length === 2);
        expect(titlesOf(element)).toStrictEqual(["Title 2", "Title 0"]);

        yield* daemon.set.states([ended(s0, 3 * hour), ended(s1, 1 * hour), ended(s2, 2 * hour)]);
        yield* settled(() => rowsOf(element).length === 3);
        expect(titlesOf(element)).toStrictEqual(["Title 2", "Title 1", "Title 0"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the order of the groups that a handler sorts, and settles when the pointer leaves",
    () =>
      Effect.gen(function* () {
        const other = workspace(2, "other");
        const newest = (group: Group) =>
          Math.max(...group.sessions.map((each) => each.lastMessage));
        const daemon = yield* Effect.provideService(
          Effect.gen(function* () {
            yield* TestClock.setTime(NOW);
            const daemon = yield* daemonDouble;
            yield* daemon.set.workspaces([demo, other]);
            yield* daemon.set.members(demo.id, [s0]);
            yield* daemon.set.members(other.id, [s1]);
            yield* daemon.set.titles([titled(s0), titled(s1)]);
            yield* daemon.set.states([ended(s0, 3 * hour), ended(s1, 1 * hour)]);
            return daemon;
          }),
          Plugins,
          loadedWith(
            plugin(
              "acme/recent-ui",
              extend((groups) => groups.toSorted((a, b) => newest(b) - newest(a))),
            ),
          ),
        );
        const element = yield* show(daemon.layer);
        yield* settled(() => rowsOf(element).length === 2);
        const headings = () => sectionsOf(element).map((group) => group[0]);
        expect(headings()).toStrictEqual(["other", "demo"]);
        pointer(list(element), "pointerenter");
        yield* daemon.set.states([ended(s0, 0), ended(s1, 1 * hour)]);
        yield* settled(() => rowsOf(element).includes("Title 0now"));
        expect(headings()).toStrictEqual(["other", "demo"]);
        pointer(list(element), "pointerleave");
        yield* settled(() => headings()[0] === "demo");
        expect(headings()).toStrictEqual(["demo", "other"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a session in the group and place it was drawn in when a handler moves it to another group, until the pointer leaves",
    () =>
      Effect.gen(function* () {
        const pinned = "acme/pins-ui/pinned";
        const daemon = yield* Effect.provideService(
          Effect.gen(function* () {
            yield* TestClock.setTime(NOW);
            const daemon = yield* daemonDouble;
            yield* daemon.set.workspaces([demo]);
            yield* daemon.set.members(demo.id, [s0, s1]);
            yield* daemon.set.titles([titled(s0), titled(s1)]);
            yield* daemon.set.states([ended(s0, 3 * hour), ended(s1, 1 * hour)]);
            return daemon;
          }),
          Plugins,
          loadedWith(
            plugin(
              "acme/pins-ui",
              extend((groups) => {
                const moved = groups.flatMap((g) => g.sessions).filter((x) => x.mark === "unread");
                return [
                  { id: pinned, title: "Pinned", sessions: moved },
                  ...groups.map((g) => ({
                    ...g,
                    sessions: g.sessions.filter((x) => x.mark !== "unread"),
                  })),
                ];
              }),
            ),
          ),
        );
        const element = yield* show(daemon.layer);
        yield* settled(() => rowsOf(element).length === 2);
        pointer(list(element), "pointerenter");
        yield* daemon.set.unread([{ session: s0, mark: "unread", readThrough: 0 }]);
        yield* settled(() => rowsOf(element).includes("Title 0"));
        expect(sectionsOf(element).map((group) => group.slice(1))).toStrictEqual([
          [],
          ["Title 1", "Title 0"],
        ]);
        pointer(list(element), "pointerleave");
        yield* settled(() => sectionsOf(element)[0]?.[1] === "Title 0");
        expect(sectionsOf(element).map((group) => group.slice(1))).toStrictEqual([
          ["Title 0"],
          ["Title 1"],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the sessions in their groups while a handler puts them in a new group, until the pointer leaves",
    () =>
      Effect.gen(function* () {
        const daemon = yield* Effect.provideService(
          Effect.gen(function* () {
            yield* TestClock.setTime(NOW);
            const daemon = yield* daemonDouble;
            yield* daemon.set.workspaces([demo]);
            yield* daemon.set.members(demo.id, [s0, s1]);
            yield* daemon.set.titles([titled(s0), titled(s1)]);
            yield* daemon.set.states([ended(s0, 3 * hour), ended(s1, 1 * hour)]);
            return daemon;
          }),
          Plugins,
          loadedWith(
            plugin(
              "acme/all-ui",
              extend((groups) =>
                groups.some((g) => g.sessions.some((x) => x.mark === "unread"))
                  ? [
                      {
                        id: "acme/all-ui/all",
                        title: "All",
                        sessions: groups.flatMap((g) => g.sessions),
                      },
                    ]
                  : groups,
              ),
            ),
          ),
        );
        const element = yield* show(daemon.layer);
        yield* settled(() => rowsOf(element).length === 2);
        pointer(list(element), "pointerenter");
        yield* daemon.set.unread([{ session: s0, mark: "unread", readThrough: 0 }]);
        yield* settled(() => false, 20);
        expect(sectionsOf(element)).toStrictEqual([["demo", "Title 1", "Title 0"]]);
        pointer(list(element), "pointerleave");
        yield* settled(() => sectionsOf(element)[0]?.[0] === "All");
        expect(sectionsOf(element)).toStrictEqual([["All", "Title 1", "Title 0"]]);
      }).pipe(Effect.scoped),
  );
});

describe("the archive button of a session row", () => {
  it.effect(
    "archives an idle session without opening it, and has none on a session that runs or asks",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* withSessions;
        daemon.answer("pico/loop/archive", (input) =>
          Effect.succeed({ _tag: "Archived", session: String(input["session"]), seq: 1 }),
        );
        yield* daemon.set.members(demo.id, [s0, s1, s2]);
        yield* daemon.set.titles([titled(s0), titled(s1), titled(s2)]);
        yield* daemon.set.unread([
          { session: s0, mark: "running", readThrough: 0 },
          { session: s2, mark: "needs you", readThrough: 0 },
        ]);
        yield* settled(() => rowsOf(element).length === 3 && rowsOf(element).includes("Title 0"));
        const buttons = () =>
          [...element.querySelectorAll("li button[aria-label^='Archive ']")].map((b) =>
            b.getAttribute("aria-label"),
          );
        expect(buttons()).toStrictEqual(["Archive Title 1"]);
        expect(
          element.querySelector("li button[aria-label='Archive Title 1']")?.getAttribute("title"),
        ).toBe("Archive");

        click(element, "li button[aria-label='Archive Title 1']");
        yield* settled(() => daemon.called.some(({ name }) => name === "pico/loop/archive"));
        expect(daemon.called.filter(({ name }) => name === "pico/loop/archive")).toStrictEqual([
          { name: "pico/loop/archive", input: { session: s1, archived: true } },
        ]);
        expect(daemon.opened).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
  it.effect("asks first when the session has a child that runs", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* withSessions;
      yield* daemon.set.children([{ parent: s0, child: s2 }]);
      yield* daemon.set.states([
        ended(s0, 3 * hour),
        ended(s1, 1 * hour),
        { session: s2, running: true, needsUser: false },
      ]);
      click(element, "li button[aria-label='Archive Title 0']");
      yield* settled(() => element.querySelector('[role="alertdialog"]') !== null);
      expect(daemon.called.filter(({ name }) => name === "pico/loop/archive")).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});
