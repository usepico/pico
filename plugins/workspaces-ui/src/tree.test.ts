// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  click,
  daemonDouble,
  labelsSeen,
  marksOf,
  platform,
  send,
  sessionId,
  settled,
  show,
  titled,
  treeOf,
  workspace,
} from "../test/tree.ts";

const s0 = sessionId(0);
const s1 = sessionId(1);
const s2 = sessionId(2);
const s3 = sessionId(3);
const s4 = sessionId(4);
const s5 = sessionId(5);
const s6 = sessionId(6);
const s7 = sessionId(7);
const s9 = sessionId(9);

const conversation = { feature: "pico/conversation-ui/conversation", props: { session: s0 } };
const inPlace = { ...conversation, where: "reuse" };
const beside = { ...conversation, where: "beside" };

const oneSession = Effect.gen(function* () {
  const daemon = yield* daemonDouble;
  const demo = workspace(1, "demo");
  yield* daemon.set.workspaces([demo]);
  yield* daemon.set.members(demo.id, [s0]);
  yield* daemon.set.titles([titled(s0)]);
  const element = yield* show(daemon.layer);
  yield* settled(() => element.querySelector("nav li > div > button") !== null);
  return { opened: daemon.opened, element };
});

describe("the session tree", () => {
  it.effect(
    "groups each workspace that is not archived with its sessions in the order they opened there, groups the sessions in no workspace under No workspace, leaves out sessions that no longer exist, and follows each list as it changes",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const demo = workspace(1, "demo");
        const old = workspace(2, "old", true);
        const empty = workspace(3, "empty");
        yield* daemon.set.workspaces([demo, old, empty]);
        yield* daemon.set.members(demo.id, [s2, s1]);
        yield* daemon.set.members(old.id, [s9]);
        yield* daemon.set.titles([titled(s0), titled(s1), titled(s2), titled(s9)]);
        const element = yield* show(daemon.layer);
        yield* settled(() => treeOf(element).length === 3);
        expect(treeOf(element)).toStrictEqual([
          ["No workspace", "Title 0"],
          ["demo", "Title 2", "Title 1"],
          ["empty"],
        ]);
        expect(element.querySelector('section[aria-label="empty"]')?.textContent).toBe(
          "emptyNo sessions",
        );

        yield* daemon.set.titles([titled(s0), titled(s1), titled(s2), titled(s3), titled(s9)]);
        yield* daemon.set.members(demo.id, [s2, s1, s3]);
        yield* settled(() => treeOf(element)[1]?.length === 4);
        expect(treeOf(element)).toStrictEqual([
          ["No workspace", "Title 0"],
          ["demo", "Title 2", "Title 1", "Title 3"],
          ["empty"],
        ]);

        yield* daemon.set.workspaces([demo, old, empty, workspace(4, "later")]);
        yield* daemon.set.titles([titled(s0), titled(s2), titled(s3)]);
        const expected = [
          ["No workspace", "Title 0"],
          ["demo", "Title 2", "Title 3"],
          ["empty"],
          ["later"],
        ];
        yield* settled(() => JSON.stringify(treeOf(element)) === JSON.stringify(expected));
        expect(treeOf(element)).toStrictEqual(expected);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows no child session, whatever workspace it opened in and whether its parent shows",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const demo = workspace(1, "demo");
        const old = workspace(2, "old", true);
        yield* daemon.set.workspaces([demo, old]);
        yield* daemon.set.members(demo.id, [s1, s4, s2, s5, s6, s7]);
        yield* daemon.set.members(old.id, [s9, s3]);
        yield* daemon.set.children([
          { parent: s1, child: s4 },
          { parent: s0, child: s5 },
          { parent: s9, child: s6 },
          { parent: s4, child: s7 },
          { parent: s2, child: s3 },
        ]);
        yield* daemon.set.titles([s0, s1, s2, s3, s4, s5, s6, s7, s9].map(titled));
        const element = yield* show(daemon.layer);
        yield* settled(() => treeOf(element).length > 0);
        expect(treeOf(element)).toStrictEqual([["demo", "Title 1", "Title 2"]]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "never shows a child when the children list drops it before the workspace and session lists do, as when the child is deleted",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const demo = workspace(1, "demo");
        yield* daemon.set.workspaces([demo]);
        yield* daemon.set.members(demo.id, [s1, s4]);
        yield* daemon.set.children([{ parent: s1, child: s4 }]);
        yield* daemon.set.titles([s1, s4].map(titled));
        const element = yield* show(daemon.layer);
        yield* settled(() => treeOf(element).length > 0);
        const seen = yield* labelsSeen(element);

        yield* daemon.set.children([]);
        yield* daemon.set.titles([s1, s4, s3].map(titled));
        yield* daemon.set.members(demo.id, [s1, s4, s3]);
        yield* settled(() => seen.has("Title 3"));
        expect(treeOf(element)).toStrictEqual([["demo", "Title 1", "Title 3"]]);

        yield* daemon.set.members(demo.id, [s1, s3]);
        yield* daemon.set.titles([s1, s3].map(titled));
        yield* settled(() => false);
        expect(treeOf(element)).toStrictEqual([["demo", "Title 1", "Title 3"]]);
        expect([...seen]).toStrictEqual(["Title 1", "Title 3"]);
      }).pipe(Effect.scoped),
  );

  it.effect("shows a session by its title, with the whole title and the id in the tooltip", () =>
    Effect.gen(function* () {
      const { element } = yield* oneSession;
      const row = element.querySelector("nav li > div > button");
      expect([row?.textContent, row?.parentElement?.getAttribute("title")]).toStrictEqual([
        "Title 0",
        `Title 0\nCreated just now\n${s0}`,
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "marks as current the row of the conversation that a click would replace, and follows the tabs",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const demo = workspace(1, "demo");
        yield* daemon.set.workspaces([demo]);
        yield* daemon.set.members(demo.id, [s1, s2]);
        yield* daemon.set.titles([titled(s1), titled(s2)]);
        const element = yield* show(daemon.layer);
        yield* settled(() => treeOf(element).length > 0);
        const current = () =>
          [...element.querySelectorAll('nav li > div > button[aria-current="true"]')].map(
            (row) => row.textContent,
          );
        const tab = (session: typeof s1) => ({ ...conversation, props: { session } });
        expect(current()).toStrictEqual([]);
        yield* daemon.set.tabs([tab(s2)]);
        yield* settled(() => current().length > 0);
        expect(current()).toStrictEqual(["Title 2"]);
        yield* daemon.set.tabs([tab(s1), tab(s2)]);
        yield* settled(() => current()[0] === "Title 1");
        expect(current()).toStrictEqual(["Title 1"]);
        yield* daemon.set.tabs([]);
        yield* settled(() => current().length === 0);
        expect(current()).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "draws a pen in New session and an archive icon in the row of a session, all hidden from assistive technology",
    () =>
      Effect.gen(function* () {
        const { element } = yield* oneSession;
        const icons = [...element.querySelectorAll("svg")];
        expect(icons.map((icon) => icon.querySelector("use")?.getAttribute("href"))).toStrictEqual([
          "#pico-icon-square-pen",
          "#pico-icon-pico-workspaces-ui-grouping",
          "#pico-icon-chevron-down",
          "#pico-icon-archive",
        ]);
        expect(icons.every((icon) => icon.getAttribute("aria-hidden") === "true")).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect("opens a clicked session's conversation in the place of the last one shown", () =>
    Effect.gen(function* () {
      const { opened, element } = yield* oneSession;
      click(element, "nav li > div > button");
      yield* settled(() => opened.length > 0);
      expect(opened).toStrictEqual([inPlace]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "opens the conversation of a session clicked with Command on a Mac, or with Control elsewhere, beside the one in use, and nothing on Control+click on a Mac",
    () =>
      Effect.gen(function* () {
        const { opened, element } = yield* oneSession;
        const clickWith = (name: string, keys: { ctrlKey?: boolean; metaKey?: boolean }) =>
          Effect.gen(function* () {
            yield* platform(name);
            opened.length = 0;
            send(element, "nav li > div > button", "click", keys);
            yield* settled(() => opened.length > 0);
            return [...opened];
          }).pipe(Effect.scoped);
        expect(yield* clickWith("MacIntel", { metaKey: true })).toStrictEqual([beside]);
        expect(yield* clickWith("MacIntel", { ctrlKey: true })).toStrictEqual([]);
        expect(yield* clickWith("MacIntel", { ctrlKey: true, metaKey: true })).toStrictEqual([]);
        for (const name of ["Win32", "Linux x86_64"]) {
          expect(yield* clickWith(name, { ctrlKey: true })).toStrictEqual([beside]);
          expect(yield* clickWith(name, { metaKey: true })).toStrictEqual([inPlace]);
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "opens beside, once, at Enter pressed on a session with the key that a click takes for it, and leaves any other key press to the browser",
    () =>
      Effect.gen(function* () {
        yield* platform("MacIntel");
        const { opened, element } = yield* oneSession;
        const press = (key: string, keys: { ctrlKey?: boolean; metaKey?: boolean }) =>
          send(element, "nav li > div > button", "keydown", { key, ...keys });
        expect(press("Enter", {})).toBe("left to the browser");
        expect(press("Enter", { ctrlKey: true })).toBe("left to the browser");
        expect(press("c", { metaKey: true })).toBe("left to the browser");
        expect(press("Enter", { metaKey: true })).toBe("taken");
        yield* settled(() => opened.length > 1);
        expect(opened).toStrictEqual([beside]);
      }).pipe(Effect.scoped),
  );
});

describe("the session tree while no plugin gives titles", () => {
  const missing = {
    _tag: "Failed",
    message: "action pico/titles/list not found: no plugin that is on defines it",
    invalid: true,
  } as const;

  const withoutTitles = Effect.gen(function* () {
    const daemon = yield* daemonDouble;
    const demo = workspace(1, "demo");
    yield* daemon.set.titlesFailure(missing);
    yield* daemon.set.workspaces([demo]);
    yield* daemon.set.members(demo.id, [s2, s1, s4]);
    yield* daemon.set.sessions([s1, s2, s4]);
    yield* daemon.set.children([{ parent: s1, child: s4 }]);
    return { daemon, demo };
  });

  it.effect("lists every session that is not a child, each as Session", () =>
    Effect.gen(function* () {
      const { daemon } = yield* withoutTitles;
      const element = yield* show(daemon.layer);
      yield* settled(() => treeOf(element).length > 0);
      expect(treeOf(element)).toStrictEqual([["demo", "Session", "Session"]]);
    }).pipe(Effect.scoped),
  );

  it.effect("has no row for a workspace member that is not a session", () =>
    Effect.gen(function* () {
      const { daemon, demo } = yield* withoutTitles;
      const element = yield* show(daemon.layer);
      yield* settled(() => treeOf(element).length > 0);
      yield* daemon.set.members(demo.id, [s2, s1, s4, s3]);
      yield* settled(() => false);
      expect(treeOf(element)).toStrictEqual([["demo", "Session", "Session"]]);
      yield* daemon.set.sessions([s1, s2, s3, s4]);
      yield* settled(() => String(treeOf(element)[0]) === "demo,Session,Session,Session");
    }).pipe(Effect.scoped),
  );

  it.effect("shows the tree as unloadable when the titles fail for any other reason", () =>
    Effect.gen(function* () {
      const { daemon } = yield* withoutTitles;
      yield* daemon.set.titlesFailure({ _tag: "Failed", message: "interrupted", mayHaveRun: true });
      const element = yield* show(daemon.layer);
      yield* settled(() => element.querySelector('[role="alert"]') !== null);
      expect(element.querySelector('[role="alert"]')?.textContent).toBe(
        "The sessions could not be loaded.",
      );
      expect(treeOf(element)).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the tree as unloadable when the workspaces fail after a list, and goes on showing the list while pico is only away",
    () =>
      Effect.gen(function* () {
        const { daemon } = yield* withoutTitles;
        const element = yield* show(daemon.layer);
        yield* settled(() => treeOf(element).length > 0);
        yield* daemon.set.holdWorkspaces(true);
        yield* settled(() => false, 50);
        expect(element.querySelector('[role="alert"]')).toBeNull();
        expect(treeOf(element)).toStrictEqual([["demo", "Session", "Session"]]);
        yield* daemon.set.holdWorkspaces(false);
        yield* daemon.set.workspacesFailure({
          _tag: "Failed",
          message: "interrupted",
          mayHaveRun: true,
        });
        yield* settled(() => element.querySelector('[role="alert"]') !== null);
        expect(element.querySelector('[role="alert"]')?.textContent).toBe(
          "The sessions could not be loaded.",
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "returns to the titles at the next connection while the tree alone holds the query, and goes back to Session when they are missing again",
    () =>
      Effect.gen(function* () {
        const { daemon } = yield* withoutTitles;
        const element = yield* show(daemon.layer);
        const seen = yield* labelsSeen(element);
        yield* settled(() => treeOf(element).length > 0);
        expect(treeOf(element)).toStrictEqual([["demo", "Session", "Session"]]);
        yield* daemon.set.titles([titled(s1), titled(s2)]);
        yield* daemon.set.titlesFailure(null);
        yield* daemon.set.reconnect([s1, s2, s4]);
        yield* settled(() => String(treeOf(element)[0]) === "demo,Title 2,Title 1");
        expect(treeOf(element)).toStrictEqual([["demo", "Title 2", "Title 1"]]);
        yield* daemon.set.titlesFailure(missing);
        yield* daemon.set.reconnect([s1, s2, s4]);
        yield* settled(() => String(treeOf(element)[0]) === "demo,Session,Session");
        expect(treeOf(element)).toStrictEqual([["demo", "Session", "Session"]]);
        yield* daemon.set.titlesFailure(null);
        yield* daemon.set.reconnect([s1, s2, s4]);
        yield* settled(() => String(treeOf(element)[0]) === "demo,Title 2,Title 1");
        expect(treeOf(element)).toStrictEqual([["demo", "Title 2", "Title 1"]]);
        expect(seen.has("Session")).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect("shows no Session row for a session made after the titles are back", () =>
    Effect.gen(function* () {
      const { daemon, demo } = yield* withoutTitles;
      const element = yield* show(daemon.layer);
      yield* settled(() => treeOf(element).length > 0);
      yield* daemon.set.titles([titled(s1), titled(s2)]);
      yield* daemon.set.titlesFailure(null);
      yield* daemon.set.reconnect([s1, s2, s4]);
      yield* settled(() => String(treeOf(element)[0]) === "demo,Title 2,Title 1");
      const seen = yield* labelsSeen(element);
      yield* daemon.set.titles([titled(s1), titled(s2), titled(s3)]);
      yield* daemon.set.sessions([s1, s2, s3, s4]);
      yield* daemon.set.members(demo.id, [s3, s2, s1, s4]);
      yield* settled(() => String(treeOf(element)[0]) === "demo,Title 3,Title 2,Title 1");
      expect([...seen].filter((label) => label.startsWith("Session"))).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});

describe("the marks of the session tree", () => {
  const read = 0;
  const marked = Effect.gen(function* () {
    const daemon = yield* daemonDouble;
    const demo = workspace(1, "demo");
    const site = workspace(2, "site");
    yield* daemon.set.workspaces([demo, site]);
    yield* daemon.set.members(demo.id, [s1, s2, s3]);
    yield* daemon.set.members(site.id, [s4, s5, s6]);
    yield* daemon.set.titles([s1, s2, s3, s4, s5, s6].map(titled));
    yield* daemon.set.unread([
      { session: s1, mark: "needs you", readThrough: read },
      { session: s2, mark: "running", readThrough: read },
      { session: s3, mark: "failed", readThrough: read },
      { session: s4, mark: "unread", readThrough: read },
    ]);
    return daemon;
  });

  it.effect(
    "draws each mark pico/unread gives a listed session, with the mark at the end of the name of the row for a screen reader, and nothing for a session without one",
    () =>
      Effect.gen(function* () {
        const daemon = yield* marked;
        const element = yield* show(daemon.layer);
        yield* settled(() => marksOf(element).some(({ mark }) => mark !== null));
        expect(marksOf(element)).toStrictEqual([
          { name: "Title 1 Needs you", mark: "needs you", drawn: true },
          { name: "Title 2 Running", mark: "running", drawn: true },
          { name: "Title 3 Failed", mark: "failed", drawn: true },
          { name: "Title 4 Unread", mark: "unread", drawn: true },
          { name: "Title 5", mark: null, drawn: false },
          { name: "Title 6", mark: null, drawn: false },
        ]);
        expect(element.querySelector("[data-own]")?.textContent).toBe("Title 1?");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "draws Paused for a paused session, as a mark with no Archive button, and the word in its name for a screen reader",
    () =>
      Effect.gen(function* () {
        const daemon = yield* marked;
        yield* daemon.set.unread([
          { session: s1, mark: "paused", readThrough: read },
          { session: s2, mark: "running", readThrough: read },
        ]);
        const element = yield* show(daemon.layer);
        yield* settled(() => marksOf(element)[0]?.mark === "paused");
        expect(marksOf(element).slice(0, 3)).toStrictEqual([
          { name: "Title 1 Paused", mark: "paused", drawn: true },
          { name: "Title 2 Running", mark: "running", drawn: true },
          { name: "Title 3", mark: null, drawn: false },
        ]);
        expect(
          [...element.querySelectorAll("li button[aria-label^='Archive ']")].map((button) =>
            button.getAttribute("aria-label"),
          ),
        ).toStrictEqual([
          "Archive Title 3",
          "Archive Title 4",
          "Archive Title 5",
          "Archive Title 6",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "takes a mark away when pico/unread stops giving it, and gives a session a mark it had none of",
    () =>
      Effect.gen(function* () {
        const daemon = yield* marked;
        const element = yield* show(daemon.layer);
        yield* settled(() => marksOf(element)[3]?.mark === "unread");
        yield* daemon.set.unread([
          { session: s5, mark: "failed", readThrough: read },
          { session: s2, mark: "unread", readThrough: read },
        ]);
        yield* settled(() => marksOf(element)[4]?.mark === "failed");
        expect(marksOf(element).map(({ mark }) => mark)).toStrictEqual([
          null,
          "unread",
          null,
          null,
          "failed",
          null,
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("gives no mark to a session the tree does not list", () =>
    Effect.gen(function* () {
      const daemon = yield* marked;
      yield* daemon.set.children([{ parent: s5, child: s6 }]);
      yield* daemon.set.unread([
        { session: s6, mark: "unread", readThrough: read },
        { session: s7, mark: "failed", readThrough: read },
        { session: s4, mark: "unread", readThrough: read },
      ]);
      const element = yield* show(daemon.layer);
      yield* settled(() => marksOf(element)[3]?.mark === "unread");
      yield* settled(() => false, 20);
      expect(marksOf(element).map(({ mark }) => mark)).toStrictEqual([
        null,
        null,
        null,
        "unread",
        null,
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "reads pico/loop/states only for the archived sessions while pico/unread is on, and subscribes to nothing again for a change of marks",
    () =>
      Effect.gen(function* () {
        const daemon = yield* marked;
        const element = yield* show(daemon.layer);
        yield* settled(() => marksOf(element)[3]?.mark === "unread");
        expect(marksOf(element)[3]?.mark).toBe("unread");
        const before = [...daemon.subscribed];
        yield* daemon.set.unread([{ session: s5, mark: "unread", readThrough: read }]);
        yield* settled(() => marksOf(element)[4]?.mark === "unread");
        expect(marksOf(element)[4]?.mark).toBe("unread");
        expect(daemon.subscribed).toStrictEqual(before);
        expect(before.filter((name) => name === "pico/loop/states")).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the other rows as they are when a mark changes", () =>
    Effect.gen(function* () {
      const daemon = yield* marked;
      const element = yield* show(daemon.layer);
      yield* settled(() => marksOf(element)[3]?.mark === "unread");
      expect(marksOf(element)[3]?.mark).toBe("unread");
      const rows = [...element.querySelectorAll("li > div > button:first-child")];
      yield* daemon.set.unread([{ session: s5, mark: "unread", readThrough: read }]);
      yield* settled(() => marksOf(element)[4]?.mark === "unread");
      expect(marksOf(element)[4]?.mark).toBe("unread");
      const after = [...element.querySelectorAll("li > div > button:first-child")];
      expect(after.filter((row, at) => row !== rows[at])).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  describe("with pico/unread off", () => {
    const off = { _tag: "Failed", message: "no such action", invalid: true } as const;

    it.effect(
      "marks the sessions that need the user or run from pico/loop/states, and no session failed or unread",
      () =>
        Effect.gen(function* () {
          const daemon = yield* marked;
          yield* daemon.set.unreadFailure(off);
          yield* daemon.set.states([
            { session: s1, running: false, needsUser: true },
            { session: s2, running: true, needsUser: false },
            { session: s3, running: false, needsUser: false },
            { session: s4, running: true, needsUser: true },
          ]);
          const element = yield* show(daemon.layer);
          yield* settled(() => marksOf(element).some(({ mark }) => mark !== null));
          expect(marksOf(element).map(({ mark }) => mark)).toStrictEqual([
            "needs you",
            "running",
            null,
            "needs you",
            null,
            null,
          ]);
        }).pipe(Effect.scoped),
    );

    it.effect(
      "marks a paused session Paused, ahead of one that only runs, behind one that asks",
      () =>
        Effect.gen(function* () {
          const daemon = yield* marked;
          yield* daemon.set.unreadFailure(off);
          yield* daemon.set.states([
            { session: s1, running: true, paused: true, needsUser: false },
            { session: s2, running: true, paused: false, needsUser: false },
            { session: s3, running: true, paused: true, needsUser: true },
          ]);
          const element = yield* show(daemon.layer);
          yield* settled(() => marksOf(element).some(({ mark }) => mark !== null));
          expect(
            marksOf(element)
              .slice(0, 3)
              .map(({ mark }) => mark),
          ).toStrictEqual(["paused", "running", "needs you"]);
        }).pipe(Effect.scoped),
    );

    const marksBack = [{ session: s5, mark: "unread", readThrough: read }] as const;

    it.effect(
      "returns to pico/unread/list at the next connection once the plugin is on again, and reads no more states",
      () =>
        Effect.gen(function* () {
          const daemon = yield* marked;
          yield* daemon.set.unreadFailure(off);
          yield* daemon.set.states([{ session: s1, running: true, needsUser: false }]);
          const element = yield* show(daemon.layer);
          yield* settled(() => marksOf(element)[0]?.mark === "running");
          expect(marksOf(element)[0]?.mark).toBe("running");
          yield* daemon.set.unreadFailure(null);
          yield* daemon.set.unread(marksBack);
          yield* daemon.set.reconnect([s1, s2]);
          yield* settled(() => marksOf(element)[4]?.mark === "unread");
          expect(marksOf(element)[4]?.mark).toBe("unread");
          expect(marksOf(element)[0]?.mark).toBeNull();
          const before = daemon.subscribed.length;
          yield* daemon.set.states([{ session: s1, running: false, needsUser: true }]);
          yield* settled(() => false, 20);
          expect(daemon.subscribed.length).toBe(before);
          expect(marksOf(element)[0]?.mark).toBeNull();
          expect(marksOf(element)[4]?.mark).toBe("unread");
        }).pipe(Effect.scoped),
    );

    it.effect("asks again for each failure, so that off, on and off again falls back again", () =>
      Effect.gen(function* () {
        const daemon = yield* marked;
        yield* daemon.set.states([{ session: s1, running: true, needsUser: false }]);
        const element = yield* show(daemon.layer);
        yield* settled(() => marksOf(element)[3]?.mark === "unread");
        expect(marksOf(element)[3]?.mark).toBe("unread");
        yield* daemon.set.unreadFailure(off);
        yield* daemon.set.reconnect([s1]);
        yield* settled(() => marksOf(element)[0]?.mark === "running");
        expect(marksOf(element)[0]?.mark).toBe("running");
        yield* daemon.set.unreadFailure(null);
        yield* daemon.set.reconnect([s1, s2]);
        yield* settled(() => marksOf(element)[3]?.mark === "unread");
        expect(marksOf(element)[3]?.mark).toBe("unread");
        yield* daemon.set.unreadFailure(off);
        yield* daemon.set.reconnect([s1]);
        yield* settled(() => marksOf(element)[0]?.mark === "running");
        expect(marksOf(element)[0]?.mark).toBe("running");
      }).pipe(Effect.scoped),
    );

    it.effect(
      "falls back and returns when pico restarts before the first list of sessions of the failed connection comes",
      () =>
        Effect.gen(function* () {
          const daemon = yield* marked;
          yield* daemon.set.holdSessions(true);
          yield* daemon.set.unreadFailure(off);
          const element = yield* show(daemon.layer);
          yield* settled(() => marksOf(element).length > 0);
          yield* daemon.set.unreadFailure(null);
          yield* daemon.set.unread(marksBack);
          yield* daemon.set.holdSessions(false);
          yield* settled(() => marksOf(element)[4]?.mark === "unread");
          expect(marksOf(element)[4]?.mark).toBe("unread");
        }).pipe(Effect.scoped),
    );

    it.effect(
      "still lists the sessions with no alert after a failure that is not invalid, and asks again at the next connection",
      () =>
        Effect.gen(function* () {
          const daemon = yield* marked;
          yield* daemon.set.unreadFailure({
            _tag: "Failed",
            message: "interrupted",
            mayHaveRun: true,
          });
          const element = yield* show(daemon.layer);
          yield* settled(() => marksOf(element).length > 0);
          expect(element.querySelector('[role="alert"]')).toBeNull();
          expect(marksOf(element)[3]?.mark).toBeNull();
          yield* daemon.set.unreadFailure(null);
          yield* daemon.set.reconnect([s1]);
          yield* settled(() => marksOf(element)[3]?.mark === "unread");
          expect(marksOf(element)[3]?.mark).toBe("unread");
        }).pipe(Effect.scoped),
    );
  });
});
