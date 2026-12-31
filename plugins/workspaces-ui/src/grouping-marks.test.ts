// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { SessionId } from "@usepico/transcript/api";
import { moreOf, names, pointer, reached, sectionsOf, spoken } from "../test/folding.ts";
import { click, Device, newDevice, pick, rightClick, settled, titled } from "../test/tree.ts";
import { choose, ended, grouped, idOf, marked, siteOf } from "../test/grouping.ts";
import { ranked, site } from "../test/folding.ts";

const sessions = (count: number) => Array.from({ length: count }, (_, n) => idOf(n));
const asking = [marked(1, "needs you"), marked(4, "failed")];
const rows = (element: Parameters<typeof sectionsOf>[0]) =>
  sectionsOf(element).map(({ rows: each }) => each);
const needsYou = (element: Parameters<typeof sectionsOf>[0]) =>
  spoken(element.querySelector("h2 button"))?.startsWith("Needs you") === true;

describe("the marks decide the group in Needs you first", () => {
  it.effect(
    "gives Needs you at once when the grouping is chosen with the pointer on the list",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* grouped(null);
        yield* daemon.set.unread(asking);
        yield* reached(() => element.querySelectorAll("li button[data-mark]").length === 2);
        pointer(element, "pointerenter");
        yield* choose(element, "Needs you first");
        yield* reached(() => needsYou(element));
        expect(rows(element)[0]).toStrictEqual(names(1, 4));
        yield* choose(element, "Group by workspace");
        yield* reached(() => !needsYou(element));
        yield* choose(element, "Needs you first");
        yield* reached(() => needsYou(element));
        expect(rows(element)[0]).toStrictEqual(names(1, 4));
      }).pipe(Effect.scoped),
  );

  it.effect("draws nothing before the marks are known at a start with the choice stored", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped("needs-you", { unreadHeld: true });
      yield* settled(() => false, 20);
      expect(element.querySelectorAll("section li")).toHaveLength(0);
      yield* daemon.set.unread(asking);
      yield* daemon.set.holdUnread(false);
      yield* reached(() => needsYou(element));
      expect(rows(element)[0]).toStrictEqual(names(1, 4));
    }).pipe(Effect.scoped),
  );

  it.effect("draws the saved lists and marks while pico is away", () =>
    Effect.gen(function* () {
      const device = yield* newDevice;
      yield* Effect.gen(function* () {
        const { daemon, element } = yield* grouped("needs-you");
        yield* daemon.set.unread(asking);
        yield* reached(() => needsYou(element));
        yield* settled(() => false, 200);
      }).pipe(Effect.provideService(Device, device), Effect.scoped);
      const { element } = yield* grouped("needs-you", { away: true }).pipe(
        Effect.provideService(Device, device),
      );
      yield* reached(() => needsYou(element));
      expect(rows(element)[0]).toStrictEqual(names(1, 4));
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the marks it had when pico/unread/list fails for another reason", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped("needs-you");
      yield* daemon.set.unread(asking);
      yield* reached(() => needsYou(element));
      yield* daemon.set.unreadFailure({ _tag: "Offline", reason: "pico/server stopped" });
      yield* daemon.set.reconnect([idOf(0), idOf(1)]);
      yield* settled(() => false, 50);
      expect(rows(element)[0]).toStrictEqual(names(1, 4));
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the button of a group that joined the hold when its hidden rows go", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      pointer(element, "pointerenter");
      yield* choose(element, "Needs you first");
      yield* reached(() => moreOf(element) !== null);
      yield* daemon.set.states([
        ...Array.from({ length: 9 }, (_, n) => ended(n, (n + 1) * 60_000)),
        ...Array.from({ length: 9 }, (_, n) => ended(9 + n, (10 + n) * 60_000, true)),
      ]);
      yield* settled(() => false, 20);
      expect(moreOf(element)).not.toBeNull();
      pointer(element, "pointerleave");
      yield* reached(() => moreOf(element) === null);
    }).pipe(Effect.scoped),
  );

  it.effect("draws the list without marks while pico/unread and pico/loop/states both fail", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped("needs-you", { unreadHeld: true });
      yield* daemon.set.unreadFailure({ _tag: "Failed", message: "no such action", invalid: true });
      yield* daemon.set.statesFailure({ _tag: "Offline", reason: "pico/server stopped" });
      yield* daemon.set.holdUnread(false);
      yield* reached(() => rows(element).flat().length > 0);
      expect(rows(element)).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("marks a session that asks once both come back at the next connection", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped("needs-you");
      yield* daemon.set.unreadFailure({ _tag: "Failed", message: "no such action", invalid: true });
      yield* daemon.set.statesFailure({ _tag: "Offline", reason: "pico/server stopped" });
      yield* daemon.set.reconnect(Array.from({ length: 18 }, (_, n) => idOf(n)));
      yield* settled(() => false, 30);
      yield* daemon.set.unreadFailure(null);
      yield* daemon.set.statesFailure(null);
      yield* daemon.set.unread(asking);
      yield* daemon.set.reconnect(Array.from({ length: 17 }, (_, n) => idOf(n)));
      yield* reached(() => needsYou(element));
      expect(rows(element)[0]).toStrictEqual(names(1, 4));
    }).pipe(Effect.scoped),
  );

  it.effect("draws a group that joins the hold by the sessions that are really in it", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped("needs-you");
      yield* daemon.set.unread(Array.from({ length: 18 }, (_, n) => marked(n, "needs you")));
      yield* reached(() => needsYou(element));
      pointer(element, "pointerenter");
      yield* daemon.set.unread([]);
      yield* settled(() => false, 20);
      const older = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TZ");
      yield* daemon.set.titles([...sessions(18), older].map(titled));
      yield* daemon.set.states([...ranked(18), { ...ended(0, 90 * 60_000), session: older }]);
      yield* daemon.set.members(site.id, [...siteOf(18), older]);
      yield* reached(() => rows(element).some((each) => each.includes("Title Z")));
      expect(moreOf(element)).toBeNull();
    }).pipe(Effect.scoped),
  );
});

// A failed session in Needs you is archived by its menu with the pointer on the list, and the Undo is pressed. The
// list of pico/unread has no archived session, so it leaves the failed mark out until the Undo, and after it.
const archivedFailed = Effect.gen(function* () {
  const { daemon, element } = yield* grouped("needs-you");
  const states = ranked(18).map((each) => ({ ...each }));
  daemon.answer("pico/loop/archive", (input) =>
    Effect.gen(function* () {
      for (const row of states)
        if (row.session === input["session"]) row.archived = input["archived"] === true;
      yield* daemon.set.states(states);
      return { _tag: "Archived", session: String(input["session"]), seq: 1 };
    }),
  );
  yield* daemon.set.unread([marked(4, "failed")]);
  yield* reached(() => needsYou(element));
  pointer(element, "pointerenter");
  rightClick(element, `[id$="-Session-${idOf(4)}"]`);
  yield* settled(() => element.querySelector('[role="menuitem"]') !== null);
  pick(element, "Archive");
  yield* reached(() => element.querySelector("nav > div > button")?.textContent === "Undo");
  yield* daemon.set.unread([]);
  return { daemon, element, states };
});

const undoneFailed = Effect.gen(function* () {
  const archived = yield* archivedFailed;
  click(archived.element, "nav > div > button");
  yield* reached(() => rows(archived.element).flat().includes("Title 4"));
  return archived;
});

describe("a session that an Undo brings back", () => {
  it.effect("returns to Needs you before its mark does, with the pointer coming back", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* undoneFailed;
      expect(rows(element)[0]).toStrictEqual(names(4));
      pointer(element, "pointerleave");
      yield* settled(() => false, 5);
      pointer(element, "pointerenter");
      yield* settled(() => false, 5);
      yield* daemon.set.unread([marked(4, "failed")]);
      yield* settled(() => false, 20);
      expect(rows(element)[0]).toStrictEqual(names(4));
      pointer(element, "pointerleave");
      yield* settled(() => false, 5);
      pointer(element, "pointerenter");
      yield* daemon.set.unread([]);
      yield* settled(() => false, 20);
      expect(rows(element)[0]).toStrictEqual(names(4));
    }).pipe(Effect.scoped),
  );

  it.effect("stays in Needs you when it is seen with the pointer on the list again", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* undoneFailed;
      pointer(element, "pointerleave");
      yield* settled(() => false, 5);
      pointer(element, "pointerenter");
      yield* daemon.set.unread([marked(4, "failed")]);
      yield* settled(() => false, 20);
      yield* daemon.set.unread([]);
      yield* settled(() => false, 20);
      expect(rows(element)[0]).toStrictEqual(names(4));
      pointer(element, "pointerleave");
      yield* reached(() => !needsYou(element));
    }).pipe(Effect.scoped),
  );

  it.effect("is held like any other at a hover much later, also when a message arrives", () =>
    Effect.gen(function* () {
      const { daemon, element, states } = yield* undoneFailed;
      yield* daemon.set.unread([marked(1, "needs you"), marked(4, "failed")]);
      pointer(element, "pointerleave");
      yield* reached(() => rows(element)[0]?.length === 2);
      expect(rows(element)[0]).toStrictEqual(names(1, 4));
      pointer(element, "pointerenter");
      yield* settled(() => false, 5);
      expect(rows(element)[0]).toStrictEqual(names(1, 4));
      yield* daemon.set.states(
        states.map((each) =>
          each.session === idOf(4) ? { ...each, lastMessage: each.lastMessage + 600_000 } : each,
        ),
      );
      yield* settled(() => false, 20);
      expect(rows(element)[0]).toStrictEqual(names(1, 4));
      pointer(element, "pointerleave");
      yield* reached(() => rows(element)[0]?.[0] === "Title 4");
    }).pipe(Effect.scoped),
  );

  it.effect("keeps its mark through a switch of the grouping and back before the Undo", () =>
    Effect.gen(function* () {
      const { element } = yield* archivedFailed;
      pointer(element, "pointerleave");
      yield* choose(element, "Group by workspace");
      yield* reached(() => element.querySelectorAll("h2").length === 2);
      yield* choose(element, "Needs you first");
      yield* reached(() => element.querySelectorAll("h2").length === 1);
      click(element, "nav > div > button");
      yield* reached(() => needsYou(element));
      expect(rows(element)[0]).toStrictEqual(names(4));
    }).pipe(Effect.scoped),
  );

  it.effect("loses the carried mark two seconds after it is back when no list follows", () =>
    Effect.gen(function* () {
      const { element } = yield* undoneFailed;
      pointer(element, "pointerleave");
      yield* settled(() => false, 5);
      expect(rows(element)[0]).toStrictEqual(names(4));
      yield* TestClock.adjust("1800 millis");
      yield* settled(() => false, 5);
      expect(rows(element)[0]).toStrictEqual(names(4));
      yield* TestClock.adjust("400 millis");
      yield* reached(() => !needsYou(element));
    }).pipe(Effect.scoped),
  );

  it.effect("loses the carried mark at the next list of marks, before the two seconds", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* undoneFailed;
      pointer(element, "pointerleave");
      yield* settled(() => false, 5);
      expect(rows(element)[0]).toStrictEqual(names(4));
      yield* daemon.set.unread([marked(1, "needs you")]);
      yield* reached(() => rows(element)[0]?.[0] === "Title 1");
      expect(rows(element)[0]).toStrictEqual(names(1));
    }).pipe(Effect.scoped),
  );
});
