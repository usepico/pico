// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { dom, sessions } from "../test/folding.ts";
import { grouped, idOf, marked } from "../test/grouping.ts";
import { names, pointer, reached } from "../test/folding.ts";
import { offline } from "../test/menus.ts";
import { Both, click, daemonDouble, settled, show, titled } from "../test/tree.ts";
import { demo } from "../test/menus.ts";
import { groupsOf, pinFrom } from "../test/pins.ts";

const headings = (element: Parameters<typeof groupsOf>[0]) =>
  groupsOf(element).map(({ heading }) => heading);

describe("Pin and Unpin while the pointer is on the list", () => {
  it.effect("move the row at once, and a new hold starts from what is then drawn", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      yield* daemon.set.pins([idOf(4)]);
      yield* reached(() => headings(element)[0] === "Pinned");
      pointer(element, "pointerenter");
      yield* pinFrom(element, 3, "Pin");
      yield* reached(() => groupsOf(element)[0]?.rows.length === 2);
      expect(groupsOf(element)[0]?.rows).toStrictEqual(names(4, 3));
      expect(groupsOf(element)[1]?.rows).not.toContain(names(3)[0]);
      click(element, 'button[aria-label="Unpin Title 4"]');
      yield* reached(() => groupsOf(element)[0]?.rows.length === 1);
      expect(groupsOf(element)[0]?.rows).toStrictEqual(names(3));
      expect(groupsOf(element)[1]?.rows).toContain(names(4)[0]);
      pointer(element, "pointerleave");
      pointer(element, "pointerenter");
      yield* daemon.set.pins([]);
      yield* settled(() => false, 20);
      expect(groupsOf(element)[0]?.rows).toStrictEqual(names(3));
      pointer(element, "pointerleave");
      yield* reached(() => headings(element)[0] === "demo");
    }).pipe(Effect.scoped),
  );

  it.effect("leave a pin that arrives from another device until the pointer leaves", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      pointer(element, "pointerenter");
      yield* daemon.set.pins([idOf(3)]);
      yield* settled(() => false, 20);
      expect(headings(element)).toStrictEqual(["demo", "site"]);
      expect(groupsOf(element)[0]?.rows).toContain(names(3)[0]);
      pointer(element, "pointerleave");
      yield* reached(() => headings(element)[0] === "Pinned");
    }).pipe(Effect.scoped),
  );

  it.effect("move only the user's session when another device's pin comes with it", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      pointer(element, "pointerenter");
      daemon.answer("pico/pins/pin", ({ session }) =>
        Effect.as(daemon.set.pins([idOf(2), session as never]), { _tag: "Changed" }),
      );
      yield* pinFrom(element, 3, "Pin");
      yield* reached(() => headings(element)[0] === "Pinned");
      expect(groupsOf(element)[0]?.rows).toStrictEqual(names(3));
      expect(groupsOf(element)[1]?.rows).toContain(names(2)[0]);
      pointer(element, "pointerleave");
      yield* reached(() => groupsOf(element)[0]?.rows.length === 2);
      expect(groupsOf(element)[0]?.rows).toStrictEqual(names(2, 3));
    }).pipe(Effect.scoped),
  );

  it.effect("draw an unpinned session beyond the row limit of its group at its place", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      yield* daemon.set.pins([idOf(8)]);
      yield* reached(() => headings(element)[0] === "Pinned");
      pointer(element, "pointerenter");
      click(element, 'button[aria-label="Unpin Title 8"]');
      yield* reached(() => headings(element)[0] === "demo");
      expect(groupsOf(element)[0]?.rows).toStrictEqual(names(0, 1, 2, 3, 4, 8));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keep the answer and the new list in either order, and a failed call moves nothing",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* grouped(null);
        pointer(element, "pointerenter");
        const late = yield* Deferred.make<void>();
        daemon.answer("pico/pins/pin", ({ session }) =>
          Effect.gen(function* () {
            yield* daemon.set.pins([session as never]);
            yield* Deferred.await(late);
            return { _tag: "Changed" };
          }),
        );
        yield* pinFrom(element, 3, "Pin");
        yield* reached(() => headings(element)[0] === "Pinned");
        yield* Deferred.succeed(late, undefined);
        yield* settled(() => false, 20);
        daemon.answer("pico/pins/pin", () => Effect.fail(offline));
        yield* pinFrom(element, 4, "Pin");
        yield* settled(() => false, 20);
        yield* daemon.set.pins([idOf(3), idOf(4)]);
        yield* settled(() => false, 20);
        expect(groupsOf(element)[0]?.rows).toStrictEqual(names(3));
        expect(groupsOf(element)[1]?.rows).toContain(names(4)[0]);
      }).pipe(Effect.scoped),
  );

  it.effect("take the last pinned session out and draw no Pinned group at once", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      yield* daemon.set.pins([idOf(3)]);
      yield* reached(() => headings(element)[0] === "Pinned");
      pointer(element, "pointerenter");
      click(element, 'button[aria-label="Unpin Title 3"]');
      yield* reached(() => headings(element)[0] === "demo");
      expect(headings(element)).toStrictEqual(["demo", "site"]);
    }).pipe(Effect.scoped),
  );
});

describe("the changes of the window while the pointer is on the list", () => {
  it.effect(
    "apply when the answer comes before the list, and take a pin of the same session twice as one",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* grouped(null);
        pointer(element, "pointerenter");
        daemon.answer("pico/pins/pin", () => Effect.succeed({ _tag: "Changed" }));
        yield* pinFrom(element, 3, "Pin");
        yield* settled(() => false, 20);
        expect(headings(element)).toStrictEqual(["demo", "site"]);
        yield* daemon.set.pins([idOf(3)]);
        yield* reached(() => headings(element)[0] === "Pinned");
        yield* pinFrom(element, 4, "Pin");
        yield* pinFrom(element, 4, "Pin");
        yield* settled(() => false, 20);
        yield* daemon.set.pins([idOf(3)]);
        yield* settled(() => false, 20);
        expect(groupsOf(element)[0]?.rows).toStrictEqual(names(3));
        yield* daemon.set.pins([idOf(3), idOf(5)]);
        yield* settled(() => false, 20);
        expect(groupsOf(element)[0]?.rows).toStrictEqual(names(3));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "let a pin undone elsewhere before any list showed it end, and not move a later pin",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* grouped(null);
        pointer(element, "pointerenter");
        daemon.answer("pico/pins/pin", () => Effect.succeed({ _tag: "Changed" }));
        yield* pinFrom(element, 3, "Pin");
        yield* settled(() => false, 20);
        yield* TestClock.adjust("11 seconds");
        yield* daemon.set.pins([idOf(3)]);
        yield* settled(() => false, 20);
        expect(headings(element)).toStrictEqual(["demo", "site"]);
        expect(groupsOf(element)[0]?.rows).toContain(names(3)[0]);
        pointer(element, "pointerleave");
        yield* reached(() => headings(element)[0] === "Pinned");
      }).pipe(Effect.scoped),
  );

  it.effect("reach every tree of the window", () =>
    Effect.gen(function* () {
      dom.localStorage.clear();
      const daemon = yield* daemonDouble;
      yield* daemon.set.workspaces([demo]);
      yield* daemon.set.members(demo.id, sessions(8));
      yield* daemon.set.titles(sessions(8).map(titled));
      const element = yield* show(daemon.layer, Both);
      yield* reached(() => element.querySelectorAll("nav section").length === 2);
      const [, other] = [...element.querySelectorAll("nav")];
      other?.querySelector("section")?.parentElement?.dispatchEvent(new dom.Event("pointerenter"));
      yield* pinFrom(element, 3, "Pin");
      yield* reached(
        () => other?.querySelector("section")?.getAttribute("aria-label") === "Pinned",
      );
      yield* daemon.set.pins([idOf(3), idOf(4)]);
      yield* settled(() => false, 20);
      expect(
        [...(other?.querySelector("section")?.querySelectorAll("li [data-own]") ?? [])].map(
          (own) => own.querySelector("span")?.textContent,
        ),
      ).toStrictEqual(names(3));
    }).pipe(Effect.scoped),
  );
});

describe("a change of the user once the list had it", () => {
  it.effect("moves no later arrival of that session, which waits for the pointer to leave", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped("needs-you");
      yield* daemon.set.pins([idOf(3)]);
      yield* reached(() => headings(element)[0] === "Pinned");
      pointer(element, "pointerenter");
      click(element, 'button[aria-label="Unpin Title 3"]');
      yield* reached(() => headings(element)[0] === "Recent");
      yield* daemon.set.unread([marked(3, "needs you")]);
      yield* settled(() => false, 20);
      expect(headings(element)).toStrictEqual(["Recent"]);
      pointer(element, "pointerleave");
      yield* reached(() => headings(element)[0] === "Needs you");
    }).pipe(Effect.scoped),
  );
});

describe("a pinned session in Needs you first while the pointer is on the list", () => {
  it.effect(
    "stays in Needs you when it is pinned there, and leaves it when the pointer leaves",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* grouped("needs-you");
        yield* daemon.set.unread([marked(3, "failed")]);
        yield* reached(() => headings(element)[0] === "Needs you");
        yield* daemon.set.pins([idOf(3)]);
        yield* settled(() => false, 20);
        expect(groupsOf(element)[0]?.rows).toStrictEqual(names(3));
        pointer(element, "pointerenter");
        yield* daemon.set.unread([]);
        yield* settled(() => false, 20);
        expect(groupsOf(element)[0]?.rows).toStrictEqual(names(3));
        pointer(element, "pointerleave");
        yield* reached(() => headings(element)[0] === "Pinned");
      }).pipe(Effect.scoped),
  );

  it.effect("moves a session whose mark cleared while the user's pin was on its way, at once", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped("needs-you");
      yield* daemon.set.unread([marked(3, "needs you")]);
      yield* reached(() => headings(element)[0] === "Needs you");
      pointer(element, "pointerenter");
      daemon.answer("pico/pins/pin", () => Effect.succeed({ _tag: "Changed" }));
      yield* pinFrom(element, 3, "Pin");
      yield* daemon.set.unread([]);
      yield* settled(() => false, 20);
      expect(headings(element)[0]).toBe("Needs you");
      yield* daemon.set.pins([idOf(3)]);
      yield* reached(() => headings(element)[0] === "Pinned");
      expect(groupsOf(element)[0]?.rows).toStrictEqual(names(3));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "go to Pinned at once for the user's pin, and back to Recent at once for the user's unpin",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* grouped("needs-you");
        pointer(element, "pointerenter");
        yield* pinFrom(element, 3, "Pin");
        yield* reached(() => headings(element)[0] === "Pinned");
        expect(groupsOf(element)[0]?.rows).toStrictEqual(names(3));
        click(element, 'button[aria-label="Unpin Title 3"]');
        yield* reached(() => headings(element)[0] === "Recent");
        expect(headings(element)).toStrictEqual(["Recent"]);
        expect(daemon.called.length).toBe(2);
      }).pipe(Effect.scoped),
  );
});
