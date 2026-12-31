// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { moreOf, names, pointer, reached, sectionsOf, spoken } from "../test/folding.ts";
import { Device, newDevice, settled } from "../test/tree.ts";
import { choose, ended, grouped, idOf, marked } from "../test/grouping.ts";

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
});
