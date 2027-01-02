// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { choose, grouped } from "../test/grouping.ts";
import { click, daemonDouble, marksOf, sessionId, settled, show, titled } from "../test/tree.ts";
import { heading, many, marked, reached, sectionsOf, spoken, titlesOf } from "../test/folding.ts";
import { demo } from "../test/menus.ts";

const [s1, s2, s3] = [1, 2, 3].map(sessionId) as [
  ReturnType<typeof sessionId>,
  ReturnType<typeof sessionId>,
  ReturnType<typeof sessionId>,
];
const off = { _tag: "Failed", message: "no such action", invalid: true } as const;

describe("a paused session in the session tree", () => {
  it.effect(
    "draws Paused as its mark, with the word in its name for a screen reader and no Archive button",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.set.workspaces([demo]);
        yield* daemon.set.members(demo.id, [s1, s2, s3]);
        yield* daemon.set.titles([s1, s2, s3].map(titled));
        yield* daemon.set.unread([
          { session: s1, mark: "paused", readThrough: 0 },
          { session: s2, mark: "running", readThrough: 0 },
        ]);
        const element = yield* show(daemon.layer);
        yield* settled(() => marksOf(element)[0]?.mark === "paused");
        expect(marksOf(element)).toStrictEqual([
          { name: "Title 1 Paused", mark: "paused", drawn: true },
          { name: "Title 2 Running", mark: "running", drawn: true },
          { name: "Title 3", mark: null, drawn: false },
        ]);
        expect(
          [...element.querySelectorAll("li button[aria-label^='Archive ']")].map((button) =>
            button.getAttribute("aria-label"),
          ),
        ).toStrictEqual(["Archive Title 3"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is marked Paused from pico/loop/states while pico/unread is off, behind Needs you and ahead of Running",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.set.workspaces([demo]);
        yield* daemon.set.members(demo.id, [s1, s2, s3]);
        yield* daemon.set.titles([s1, s2, s3].map(titled));
        yield* daemon.set.unreadFailure(off);
        yield* daemon.set.states([
          { session: s1, running: true, paused: true, needsUser: false },
          { session: s2, running: true, paused: false, needsUser: false },
          { session: s3, running: true, paused: true, needsUser: true },
        ]);
        const element = yield* show(daemon.layer);
        yield* settled(() => marksOf(element).some(({ mark }) => mark !== null));
        expect(marksOf(element).map(({ mark }) => mark)).toStrictEqual([
          "paused",
          "running",
          "needs you",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("counts Paused in a collapsed heading just before Running", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* many(12);
      yield* daemon.set.unread([
        marked(11, "running"),
        marked(10, "paused"),
        marked(9, "paused"),
        marked(8, "failed"),
        marked(7, "unread"),
      ]);
      yield* reached(() => titlesOf(element).length === 10);
      click(element, "h2 button");
      yield* reached(() => heading(element)?.getAttribute("aria-expanded") === "false");
      expect(spoken(heading(element))).toBe("demo 1 Failed 1 Unread 2 Paused 1 Running");
    }).pipe(Effect.scoped),
  );

  it.effect("stays out of Needs you in Needs you first", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      yield* daemon.set.unread([marked(1, "paused"), marked(4, "failed")]);
      yield* reached(() => element.querySelectorAll("li button[data-mark]").length === 2);
      yield* choose(element, "Needs you first");
      yield* reached(
        () => spoken(element.querySelector("h2 button"))?.startsWith("Needs you") === true,
      );
      expect(sectionsOf(element)[0]?.rows).toHaveLength(1);
      expect(sectionsOf(element)[0]?.rows[0]).toContain("Title 4");
    }).pipe(Effect.scoped),
  );
});
