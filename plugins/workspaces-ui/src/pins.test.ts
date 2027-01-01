// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import * as TestClock from "effect/testing/TestClock";
import { click, Device, newDevice, rightClick, settled } from "../test/tree.ts";
import { extend, plugin } from "../test/groups.ts";
import { choose, grouped, groupingButton, idOf, marked } from "../test/grouping.ts";
import { type Group, SessionRow } from "./api.ts";
import { names, ranked, reached, spoken } from "../test/folding.ts";
import { buttonsOf, groupsOf, pinFrom, slotsOf } from "../test/pins.ts";
import { alert, dropped, offline, rowOf } from "../test/menus.ts";

describe("the Pinned group", () => {
  it.effect("is not drawn while nothing is pinned", () =>
    Effect.gen(function* () {
      const { element } = yield* grouped(null);
      expect(groupsOf(element).map(({ heading }) => heading)).toStrictEqual(["demo", "site"]);
    }).pipe(Effect.scoped),
  );

  it.effect("is on top by workspace, in the order of the pins, with every pinned row", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      yield* daemon.set.pins([12, 3, 15, 1, 2, 4, 5, 6, 7].map(idOf));
      yield* reached(() => groupsOf(element)[0]?.heading === "Pinned");
      const [pinned, demo, site] = groupsOf(element);
      expect(pinned?.rows).toStrictEqual(names(12, 3, 15, 1, 2, 4, 5, 6, 7));
      expect(demo?.rows).toStrictEqual(names(0, 8, 9));
      expect(site?.rows).toStrictEqual(names(10, 11, 13, 14, 16));
      expect(element.querySelector("[data-more='pico/workspaces-ui/pinned']")).toBeNull();
    }).pipe(Effect.scoped),
  );
});

describe("the Pinned group in Needs you first", () => {
  it.effect("is between Needs you and Recent, which no longer hold its sessions", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped("needs-you");
      yield* daemon.set.unread([marked(1, "needs you"), marked(4, "failed")]);
      yield* daemon.set.pins([6, 3].map(idOf));
      yield* reached(() => groupsOf(element).length === 3);
      const [needs, pinned, recent] = groupsOf(element);
      expect(needs?.rows).toStrictEqual(names(1, 4));
      expect(pinned?.rows).toStrictEqual(names(6, 3));
      expect(recent?.rows).not.toContain(names(6)[0]);
      expect(recent?.rows).not.toContain(names(3)[0]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves a pinned session that asks or failed in Needs you, and takes it back to its place when its mark clears",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* grouped("needs-you");
        yield* daemon.set.pins([6, 3, 8].map(idOf));
        yield* reached(() => groupsOf(element).length === 2);
        yield* daemon.set.unread([marked(3, "needs you"), marked(8, "failed")]);
        yield* reached(() => groupsOf(element).length === 3);
        expect(groupsOf(element)[0]?.rows).toStrictEqual(names(3, 8));
        expect(groupsOf(element)[1]?.rows).toStrictEqual(names(6));
        yield* daemon.set.unread([]);
        yield* reached(() => groupsOf(element).length === 2);
        expect(groupsOf(element)[0]?.rows).toStrictEqual(names(6, 3, 8));
      }).pipe(Effect.scoped),
  );
});

describe("a pinned row", () => {
  it.effect(
    "names its workspace after its mark in both groupings, and has Unpin where Archive was, except when it asks or runs",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* grouped(null);
        yield* daemon.set.unread([
          marked(3, "unread"),
          marked(12, "needs you"),
          marked(5, "running"),
        ]);
        yield* daemon.set.pins([3, 12, 15, 5].map(idOf));
        yield* reached(() => groupsOf(element)[0]?.heading === "Pinned");
        expect(slotsOf(element, "Pinned")).toStrictEqual(["demo", "?site", "site", "demo"]);
        expect(buttonsOf(element, "Unpin")).toStrictEqual(["Unpin Title 3", "Unpin Title F"]);
        expect(buttonsOf(element, "Archive")).not.toContain("Archive Title 3");
        expect(
          element
            .querySelector(`button[data-session="${idOf(3)}"]`)
            ?.getAttribute("aria-description"),
        ).toContain("Pinned");
        expect(element.querySelector("section h2 use")?.getAttribute("href")).toBe(
          "#pico-icon-pico-workspaces-ui-pin",
        );
        expect(
          element.querySelector('button[aria-label="Unpin Title 3"] use')?.getAttribute("href"),
        ).toBe("#pico-icon-pico-workspaces-ui-pin");
      }).pipe(Effect.scoped),
  );
});

const sessionsOf = (count: number) => Array.from({ length: count }, (_, n) => idOf(n));
const pinned = "button[data-group='pico/workspaces-ui/pinned']";

describe("Pin and Unpin", () => {
  it.effect(
    "pin a session from its menu, which moves its row when pico has the pin and not before, and the menu then offers Unpin",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* grouped(null);
        const release = yield* Deferred.make<void>();
        daemon.answer("pico/pins/pin", ({ session }) =>
          Effect.gen(function* () {
            yield* Deferred.await(release);
            yield* daemon.set.pins([session as never]);
            return { _tag: "Changed" };
          }),
        );
        yield* pinFrom(element, 3, "Pin");
        yield* settled(() => daemon.called.some(({ name }) => name === "pico/pins/pin"), 50);
        expect(daemon.called.at(-1)).toStrictEqual({
          name: "pico/pins/pin",
          input: { session: idOf(3), pinned: true },
        });
        expect(groupsOf(element).map(({ heading }) => heading)).toStrictEqual(["demo", "site"]);
        yield* Deferred.succeed(release, undefined);
        yield* reached(() => groupsOf(element)[0]?.heading === "Pinned");
        expect(groupsOf(element)[0]?.rows).toStrictEqual(names(3));
        expect(alert(element)).toBeUndefined();
        rightClick(element, rowOf(3));
        yield* reached(() => element.querySelectorAll('[role="menuitem"]').length === 4);
        expect(
          [...element.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent),
        ).toStrictEqual(["Unpin", "Open to the side", "Copy ID", "Archive"]);
      }).pipe(Effect.scoped),
  );

  it.effect("unpins from the button in the row, which sends the row back to its workspace", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      yield* daemon.set.pins([3, 4].map(idOf));
      yield* reached(() => groupsOf(element)[0]?.heading === "Pinned");
      click(element, 'button[aria-label="Unpin Title 3"]');
      yield* reached(() => groupsOf(element)[0]?.rows.length === 1);
      expect(daemon.called.at(-1)).toStrictEqual({
        name: "pico/pins/pin",
        input: { session: idOf(3), pinned: false },
      });
      expect(groupsOf(element)[0]?.rows).toStrictEqual(names(4));
      expect(groupsOf(element)[1]?.rows).toContain(names(3)[0]);
    }).pipe(Effect.scoped),
  );

  it.effect("unpins from the menu of a pinned session", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      yield* daemon.set.pins([idOf(3)]);
      yield* reached(() => groupsOf(element)[0]?.heading === "Pinned");
      yield* pinFrom(element, 3, "Unpin");
      yield* reached(() => groupsOf(element)[0]?.heading === "demo");
      expect(daemon.called.at(-1)?.input).toStrictEqual({ session: idOf(3), pinned: false });
    }).pipe(Effect.scoped),
  );

  it.effect("says so when pico refuses, does not answer or no longer has the session", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      yield* daemon.set.pins([idOf(4)]);
      yield* reached(() => groupsOf(element)[0]?.heading === "Pinned");
      const tries = [
        [3, "Pin", offline, "Could not pin Title 3: pico is not reachable"],
        [3, "Pin", dropped, "pico did not answer, so Title 3 may still have been pinned."],
        [3, "Pin", { _tag: "NoSession" }, "Could not pin Title 3: the session no longer exists"],
        [4, "Unpin", offline, "Could not unpin Title 4: pico is not reachable"],
        [4, "Unpin", dropped, "pico did not answer, so Title 4 may still have been unpinned."],
      ] as const;
      for (const [n, label, outcome, text] of tries) {
        daemon.answer("pico/pins/pin", () =>
          "_tag" in outcome && outcome._tag === "NoSession"
            ? Effect.succeed(outcome)
            : Effect.fail(outcome as typeof offline),
        );
        yield* pinFrom(element, n, label);
        yield* reached(() => alert(element) === text);
        expect(groupsOf(element)[0]?.rows).toStrictEqual(names(4));
      }
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the pin of an archived session, and Undo brings it back to its place", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      const states = ranked(18);
      daemon.answer("pico/loop/archive", (input) =>
        Effect.gen(function* () {
          yield* daemon.set.states(
            states.map((row) =>
              row.session === input["session"]
                ? { ...row, archived: input["archived"] === true }
                : row,
            ),
          );
          return { _tag: "Archived", session: input["session"], seq: 1 };
        }),
      );
      yield* daemon.set.pins([6, 3, 9].map(idOf));
      yield* reached(() => groupsOf(element)[0]?.rows.length === 3);
      yield* pinFrom(element, 3, "Archive");
      yield* reached(() => groupsOf(element)[0]?.rows.length === 2);
      expect(groupsOf(element)[0]?.rows).toStrictEqual(names(6, 9));
      click(element, "nav > div > button");
      yield* reached(() => groupsOf(element)[0]?.rows.length === 3);
      expect(groupsOf(element)[0]?.rows).toStrictEqual(names(6, 3, 9));
    }).pipe(Effect.scoped),
  );

  it.effect("shows nothing for the pin of a session in a closed workspace", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      yield* daemon.set.pins([12].map(idOf));
      yield* reached(() => groupsOf(element)[0]?.heading === "Pinned");
      yield* daemon.set.members("01KDVDNA006WS0A7AS7VS1W0W2", []);
      yield* daemon.set.workspaces([]);
      yield* settled(() => false, 20);
      expect(element.textContent).not.toContain("Pinned");
    }).pipe(Effect.scoped),
  );
});

describe("the heading of Pinned", () => {
  it.effect(
    "shows its total when collapsed with no mark by workspace, its marks instead when it has any, and its total always in Needs you first",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* grouped(null);
        yield* daemon.set.pins([3, 4, 5].map(idOf));
        yield* reached(() => groupsOf(element)[0]?.heading === "Pinned");
        expect(spoken(element.querySelector("h2"))).toBe("Pinned");
        expect(
          element.querySelector('h2 [data-testid="workspaces-ui/group-name"]')?.textContent,
        ).toBe("Pinned");
        expect(element.querySelector('[data-testid="workspaces-ui/group-counts"]')).toBeNull();
        click(element, pinned);
        yield* reached(() => spoken(element.querySelector("h2")) === "Pinned, 3 sessions");
        yield* daemon.set.unread([marked(4, "unread")]);
        yield* reached(() => spoken(element.querySelector("h2")) === "Pinned 1 Unread");
        expect(
          element.querySelector('h2 [data-testid="workspaces-ui/group-counts"]'),
        ).not.toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect("has its total in Needs you first", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped("needs-you");
      yield* daemon.set.pins([3, 4].map(idOf));
      yield* reached(() => groupsOf(element).length === 2);
      expect(spoken(element.querySelector("h2"))).toBe("Pinned, 2 sessions");
    }).pipe(Effect.scoped),
  );
});

describe("when pico/pins cannot be read", () => {
  it.effect("draws the list without pins while pico/pins is off", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null, { pinsHeld: true });
      yield* daemon.set.pinsFailure({ _tag: "Failed", message: "no such action", invalid: true });
      yield* daemon.set.holdPins(false);
      yield* reached(() => groupsOf(element).length === 2);
      expect(groupsOf(element).map(({ heading }) => heading)).toStrictEqual(["demo", "site"]);
    }).pipe(Effect.scoped),
  );

  for (const grouping of ["workspace", "needs-you"] as const)
    it.effect(
      `waits for the first pins in ${grouping}, then draws without them after half a second`,
      () =>
        Effect.gen(function* () {
          const { daemon, element } = yield* grouped(grouping, { pinsHeld: true });
          yield* settled(() => false, 20);
          expect(element.querySelectorAll("section li")).toHaveLength(0);
          yield* TestClock.adjust("500 millis");
          yield* settled(() => element.querySelectorAll("section li").length > 0, 10);
          expect(element.querySelectorAll("section li").length).toBeGreaterThan(0);
          expect(groupsOf(element).some(({ heading }) => heading === "Pinned")).toBe(false);
          yield* daemon.set.holdPins(false);
          yield* daemon.set.pins([idOf(3)]);
          yield* reached(() => groupsOf(element).some(({ heading }) => heading === "Pinned"));
        }).pipe(Effect.scoped),
    );

  const saved = (ids: ReadonlyArray<number>) =>
    Effect.gen(function* () {
      const device = yield* newDevice;
      yield* Effect.gen(function* () {
        const { daemon, element } = yield* grouped("workspace");
        yield* daemon.set.pins(ids.map(idOf));
        yield* reached(() => groupsOf(element)[0]?.heading === "Pinned");
        yield* settled(() => false, 200);
      }).pipe(Effect.provideService(Device, device), Effect.scoped);
      return device;
    });

  for (const grouping of ["workspace", "needs-you"] as const)
    it.effect(
      `draws no list from the pins the device saved when pico sends its own in time, in ${grouping}`,
      () =>
        Effect.gen(function* () {
          const device = yield* saved([3, 4]);
          const { daemon, element } = yield* grouped(grouping, { pinsHeld: true }).pipe(
            Effect.provideService(Device, device),
          );
          yield* settled(() => false, 40);
          expect(element.querySelectorAll("section li")).toHaveLength(0);
          yield* daemon.set.pins([idOf(5)]);
          yield* daemon.set.holdPins(false);
          yield* reached(() => groupsOf(element).some(({ heading }) => heading === "Pinned"));
          expect(groupsOf(element).find(({ heading }) => heading === "Pinned")?.rows).toStrictEqual(
            names(5),
          );
        }).pipe(Effect.scoped),
    );

  it.effect("draws the list from the saved pins once the wait is over while pico is silent", () =>
    Effect.gen(function* () {
      const device = yield* saved([3, 4]);
      const { element } = yield* grouped("workspace", { pinsHeld: true }).pipe(
        Effect.provideService(Device, device),
      );
      yield* settled(() => false, 40);
      expect(element.querySelectorAll("section li")).toHaveLength(0);
      yield* TestClock.adjust("500 millis");
      yield* settled(() => element.querySelectorAll("section li").length > 0, 10);
      expect(groupsOf(element)[0]?.rows).toStrictEqual(names(3, 4));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "draws no saved pin when the first answer says pico/pins is off, with no list of sessions yet",
    () =>
      Effect.gen(function* () {
        const device = yield* saved([3, 4]);
        const { daemon, element } = yield* grouped("workspace", { pinsHeld: true }).pipe(
          Effect.provideService(Device, device),
        );
        yield* daemon.set.holdSessions(true);
        yield* daemon.set.pinsFailure({ _tag: "Failed", message: "no such action", invalid: true });
        yield* daemon.set.holdPins(false);
        yield* settled(() => element.querySelectorAll("section li").length > 0, 40);
        expect(groupsOf(element).map(({ heading }) => heading)).toStrictEqual(["demo", "site"]);
      }).pipe(Effect.scoped),
  );

  it.effect("shows the pins once the plugin is back and the list of sessions comes anew", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped("workspace", { pinsHeld: true });
      yield* daemon.set.pinsFailure({ _tag: "Failed", message: "no such action", invalid: true });
      yield* daemon.set.holdPins(false);
      yield* settled(() => element.querySelectorAll("section li").length > 0, 40);
      expect(groupsOf(element).map(({ heading }) => heading)).toStrictEqual(["demo", "site"]);
      yield* daemon.set.pins([3, 4].map(idOf));
      yield* daemon.set.pinsFailure(null);
      yield* daemon.set.reconnect(sessionsOf(17));
      yield* reached(() => groupsOf(element)[0]?.heading === "Pinned");
      expect(groupsOf(element)[0]?.rows).toStrictEqual(names(3, 4));
    }).pipe(Effect.scoped),
  );

  it.effect("draws a switch of the grouping at once while pico is silent", () =>
    Effect.gen(function* () {
      const { element } = yield* grouped("workspace", { pinsHeld: true });
      yield* TestClock.adjust("500 millis");
      yield* settled(() => element.querySelectorAll("section li").length > 0, 10);
      yield* reached(() => element.querySelector(groupingButton) !== null);
      yield* choose(element, "Needs you first");
      yield* settled(() => groupsOf(element).some(({ heading }) => heading === "Recent"), 60);
      expect(groupsOf(element).some(({ heading }) => heading === "Recent")).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the pins it had when the list fails for another reason", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      yield* daemon.set.pins([3, 4].map(idOf));
      yield* reached(() => groupsOf(element)[0]?.heading === "Pinned");
      yield* daemon.set.pinsFailure({ _tag: "Offline", reason: "pico/server stopped" });
      yield* daemon.set.reconnect(sessionsOf(17));
      yield* settled(() => false, 30);
      expect(groupsOf(element)[0]?.rows).toStrictEqual(names(3, 4));
    }).pipe(Effect.scoped),
  );
});

describe("a plugin's handler of the groups", () => {
  it.effect(
    "gets the Pinned group like any other, beside a group of its own with the same title",
    () =>
      Effect.gen(function* () {
        const seen: Array<ReadonlyArray<string>> = [];
        const { daemon, element } = yield* grouped(null, {
          plugins: [
            plugin(
              "acme/pins-ui",
              extend((all) => {
                seen.push(all.map(({ id }) => id));
                const own = all
                  .flatMap(({ sessions }) => sessions)
                  .filter(({ id }) => id === idOf(4));
                return [
                  ...all.map((group) => ({
                    ...group,
                    sessions: group.sessions.filter(({ id }) => id !== idOf(4)),
                  })),
                  { id: "acme/pins-ui/pinned", title: "Pinned", sessions: own },
                ];
              }),
            ),
          ],
        });
        yield* daemon.set.pins([3].map(idOf));
        yield* reached(
          () => groupsOf(element).filter(({ heading }) => heading === "Pinned").length === 2,
        );
        expect(seen.at(-1)?.[0]).toBe("pico/workspaces-ui/pinned");
      }).pipe(Effect.scoped),
  );

  it.effect("hides the sessions of a Pinned group it drops, as it does those it leaves out", () =>
    Effect.gen(function* () {
      const drop = (all: ReadonlyArray<Group>) =>
        all.filter(({ id }) => id !== "pico/workspaces-ui/pinned");
      const { daemon, element } = yield* grouped(null, {
        plugins: [plugin("acme/plain-ui", extend(drop))],
      });
      yield* daemon.set.pins([3].map(idOf));
      yield* settled(() => false, 30);
      expect(groupsOf(element).map(({ heading }) => heading)).toStrictEqual(["demo", "site"]);
      expect(element.textContent).not.toContain("Title 3");
    }).pipe(Effect.scoped),
  );
});

const Pinned = Html.component({
  name: "Pinned",
  props: SessionRow.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.span.attr("data-pinned", String(h.props.pinned)).children(h.props.session.title),
});

describe("a replacement of the row", () => {
  it.effect("is told whether its session is pinned", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null, { row: SessionRow.toLayer(Pinned) });
      yield* daemon.set.pins([idOf(3)]);
      yield* reached(() => groupsOf(element)[0]?.heading === "Pinned");
      const told = [...element.querySelectorAll("[data-pinned]")].map((each) => [
        each.textContent,
        each.getAttribute("data-pinned"),
      ]);
      expect(told.slice(0, 2)).toStrictEqual([
        ["Title 3", "true"],
        ["Title 0", "false"],
      ]);
    }).pipe(Effect.scoped),
  );

  it("takes pinned as a boolean prop beside the others", () => {
    const row = {
      session: {
        id: idOf(3),
        title: "Title 3",
        created: 0,
        lastMessage: 0,
        mark: null,
        workspace: null,
      },
      current: false,
      showsWorkspace: true,
    };
    const decode = Schema.decodeUnknownSync(SessionRow.props);
    expect(decode({ ...row, pinned: true })).toStrictEqual({ ...row, pinned: true });
    expect(() => decode({ ...row, pinned: "yes" })).toThrow();
    expect(() => decode(row)).toThrow();
  });
});
