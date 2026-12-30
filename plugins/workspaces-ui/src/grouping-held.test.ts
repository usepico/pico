// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { names, pointer, reached, sectionsOf, spoken } from "../test/folding.ts";
import { settled, titled } from "../test/tree.ts";
import { choose, ended, grouped, idOf, marked, ranked, site, siteOf } from "../test/grouping.ts";

const asking = [marked(1, "needs you"), marked(4, "failed")];
const rows = (element: Parameters<typeof sectionsOf>[0]) =>
  sectionsOf(element).map(({ rows: each }) => each);
const marksIn = (element: Parameters<typeof sectionsOf>[0]) =>
  [...element.querySelectorAll("li button[data-mark]")].map((button) => [
    button.textContent?.slice(0, 7),
    button.getAttribute("data-mark"),
  ]);

describe("Needs you first while the pointer is on the list", () => {
  it.effect(
    "shows the mark of a session that starts to ask in place, and moves it when the pointer leaves",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* grouped("needs-you");
        yield* daemon.set.unread(asking);
        yield* reached(() => rows(element).length === 2);
        pointer(element, "pointerenter");
        yield* daemon.set.unread([...asking, marked(6, "needs you")]);
        yield* settled(() => false, 20);
        expect(marksIn(element)).toContainEqual(["Title 6", "needs you"]);
        expect(rows(element)[0]).toStrictEqual(names(1, 4));
        expect(rows(element)[1]).toContain(names(6)[0]);
        pointer(element, "pointerleave");
        yield* reached(() => rows(element)[0]?.length === 3);
        expect(rows(element)[0]).toStrictEqual(names(1, 4, 6).toSorted());
        expect(rows(element)[1]).not.toContain(names(6)[0]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a session in Needs you after it is answered or seen, until the pointer leaves",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* grouped("needs-you");
        yield* daemon.set.unread(asking);
        yield* reached(() => rows(element).length === 2);
        pointer(element, "pointerenter");
        yield* daemon.set.unread([]);
        yield* settled(() => false, 20);
        expect(rows(element)[0]).toStrictEqual(names(1, 4));
        pointer(element, "pointerleave");
        yield* reached(() => rows(element).length === 1);
      }).pipe(Effect.scoped),
  );

  it.effect("draws a session that is new to pico at once in Recent", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped("needs-you", { count: 17 });
      yield* daemon.set.unread(asking);
      yield* reached(() => rows(element).length === 2);
      pointer(element, "pointerenter");
      const all = [...Array.from({ length: 17 }, (_, n) => idOf(n)), idOf(17)];
      yield* daemon.set.members(site.id, [...siteOf(17), idOf(17)]);
      yield* daemon.set.titles(all.map(titled));
      yield* daemon.set.states([ended(17, 0), ...ranked(17)]);
      yield* reached(() => rows(element)[1]?.[0] === names(17)[0]);
      expect(rows(element)[0]).toStrictEqual(names(1, 4));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "puts a session that is new to pico and already asks in Needs you at once, and one that asks later in Recent",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* grouped("needs-you", { count: 16 });
        yield* daemon.set.unread(asking);
        yield* reached(() => rows(element).length === 2);
        pointer(element, "pointerenter");
        const all = Array.from({ length: 17 }, (_, n) => idOf(n));
        yield* daemon.set.members(site.id, [...siteOf(16), idOf(16)]);
        yield* daemon.set.titles(all.map(titled));
        yield* daemon.set.unread([...asking, marked(16, "needs you")]);
        yield* daemon.set.states([ended(16, 0), ...ranked(16)]);
        yield* reached(() => rows(element)[0]?.length === 3);
        expect(rows(element)[0]).toStrictEqual(names(16, 1, 4));
        yield* daemon.set.unread([...asking, marked(16, "needs you"), marked(6, "needs you")]);
        yield* settled(() => false, 20);
        expect(rows(element)[0]).toStrictEqual(names(16, 1, 4));
        expect(rows(element)[1]).toContain(names(6)[0]);
      }).pipe(Effect.scoped),
  );

  it.effect("applies a choice of grouping at once, and holds the groups it drew", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      pointer(element, "pointerenter");
      yield* choose(element, "Needs you first");
      yield* reached(() => spoken(element.querySelector("h2 button")) === "Recent, 18 sessions");
      yield* daemon.set.unread(asking);
      yield* settled(() => false, 20);
      expect(sectionsOf(element)).toHaveLength(1);
      expect(marksIn(element).map(([, mark]) => mark)).toStrictEqual(["needs you", "failed"]);
      yield* choose(element, "Group by workspace");
      yield* reached(() => spoken(element.querySelector("h2 button")) === "demo");
      pointer(element, "pointerleave");
      expect(sectionsOf(element).map(({ heading }) => heading?.slice(0, 4))).toStrictEqual([
        "demo",
        "site",
      ]);
    }).pipe(Effect.scoped),
  );
});
