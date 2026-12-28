// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  click,
  daemonDouble,
  labelsSeen,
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
  yield* settled(() => element.querySelector("nav li button") !== null);
  return { opened: daemon.opened, element };
});

describe("the session tree", () => {
  it.effect(
    "groups each workspace that is not archived with its sessions in the order they opened there, leaves out sessions in no workspace and sessions that no longer exist, and follows each list as it changes",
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
        yield* settled(() => treeOf(element).length > 0);
        expect(treeOf(element)).toStrictEqual([["demo", "Title 2", "Title 1"], ["empty"]]);
        expect(element.querySelector('section[aria-label="empty"]')?.textContent).toBe(
          "emptyNo sessions",
        );

        yield* daemon.set.titles([titled(s0), titled(s1), titled(s2), titled(s3), titled(s9)]);
        yield* daemon.set.members(demo.id, [s2, s1, s3]);
        yield* settled(() => treeOf(element)[0]?.length === 4);
        expect(treeOf(element)).toStrictEqual([
          ["demo", "Title 2", "Title 1", "Title 3"],
          ["empty"],
        ]);

        yield* daemon.set.workspaces([demo, old, empty, workspace(4, "later")]);
        yield* daemon.set.titles([titled(s0), titled(s2), titled(s3)]);
        const expected = [["demo", "Title 2", "Title 3"], ["empty"], ["later"]];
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
      const row = element.querySelector("nav li button");
      expect([row?.textContent, row?.getAttribute("title")]).toStrictEqual([
        "Title 0",
        `Title 0\n${s0}`,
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
          [...element.querySelectorAll('nav li > button[aria-current="true"]')].map(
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
    "draws a folder before each workspace and a pen in New session, all hidden from assistive technology",
    () =>
      Effect.gen(function* () {
        const { element } = yield* oneSession;
        const icons = [...element.querySelectorAll("svg")];
        expect(icons.map((icon) => icon.parentElement?.tagName)).toStrictEqual(["BUTTON", "H2"]);
        expect(icons.map((icon) => icon.getAttribute("aria-hidden"))).toStrictEqual([
          "true",
          "true",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("opens a clicked session's conversation in the place of the last one shown", () =>
    Effect.gen(function* () {
      const { opened, element } = yield* oneSession;
      click(element, "nav li button");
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
            send(element, "nav li button", "click", keys);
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
          send(element, "nav li button", "keydown", { key, ...keys });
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
