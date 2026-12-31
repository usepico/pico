// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type { Element as DomElement, Window } from "happy-dom";
import { click, menuLabels, pick, rightClick, settled } from "../test/tree.ts";
import { alert, archived, offline, rowOf, status, withSessions } from "../test/menus.ts";

const dom = globalThis as unknown as Window;

describe("the focus when an archive answers", () => {
  const archiveWhileFocused = (
    focusOn: (element: DomElement) => Effect.Effect<{ focus: () => void }>,
  ) =>
    Effect.gen(function* () {
      const { daemon, element, states } = yield* withSessions();
      const answered = yield* Deferred.make<void>();
      daemon.answer("pico/loop/archive", (input) =>
        Effect.gen(function* () {
          yield* Deferred.await(answered);
          Object.assign(states[0] ?? {}, { archived: true });
          yield* daemon.set.states(states as never);
          return archived(String(input["session"]));
        }),
      );
      rightClick(element, rowOf(0));
      yield* settled(() => menuLabels(element).length > 0);
      pick(element, "Archive");
      const target = yield* focusOn(element);
      target.focus();
      yield* Deferred.succeed(answered, undefined);
      yield* settled(() => status(element) === "Archived Title 0");
      return target;
    });

  it.effect("leaves the focus in a field the user moved to while the archive was on its way", () =>
    Effect.gen(function* () {
      const field = dom.document.createElement("textarea");
      dom.document.body.append(field);
      yield* Effect.addFinalizer(() => Effect.sync(() => field.remove()));
      yield* archiveWhileFocused(() => Effect.succeed(field));
      expect(dom.document.activeElement).toBe(field);
    }).pipe(Effect.scoped),
  );

  it.effect("takes the focus for Undo when it is on a row of the tree as the archive answers", () =>
    Effect.gen(function* () {
      yield* archiveWhileFocused((element) =>
        Effect.succeed(
          element.querySelector(`${rowOf(1)} > button`) as unknown as { focus: () => void },
        ),
      );
      yield* settled(() => dom.document.activeElement?.textContent === "Undo");
      expect(dom.document.activeElement?.textContent).toBe("Undo");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the grouping menu open when the archive answers while the user has it open",
    () =>
      Effect.gen(function* () {
        const choices = (element: DomElement) => element.querySelectorAll('[role="menuitemradio"]');
        const choice = yield* archiveWhileFocused((element) =>
          Effect.gen(function* () {
            click(element, 'button[aria-label="Group sessions"]');
            yield* settled(() => choices(element).length === 2);
            return choices(element)[0] as unknown as { focus: () => void };
          }),
        );
        yield* settled(() => dom.document.activeElement?.textContent === "Undo", 50);
        expect(dom.document.activeElement).toBe(choice);
        expect(dom.document.querySelectorAll('[role="menuitemradio"]')).toHaveLength(2);
      }).pipe(Effect.scoped),
  );
});

describe("the menu of a row whose archive answers", () => {
  const rowMenuOpen = (element: DomElement) =>
    [...element.querySelectorAll('[role="menu"]')].some(
      (menu) =>
        menu.querySelector('[role="menuitem"]') !== null && !menu.hasAttribute("data-closed"),
    );

  const archiveThenOpenMenuOf = (reopened: number) =>
    Effect.gen(function* () {
      const { daemon, element, states } = yield* withSessions();
      const answered = yield* Deferred.make<void>();
      daemon.answer("pico/loop/archive", (input) =>
        Effect.gen(function* () {
          yield* Deferred.await(answered);
          Object.assign(states[0] ?? {}, { archived: true });
          yield* daemon.set.states(states as never);
          return archived(String(input["session"]));
        }),
      );
      rightClick(element, rowOf(0));
      yield* settled(() => rowMenuOpen(element));
      pick(element, "Archive");
      yield* settled(() => !rowMenuOpen(element));
      rightClick(element, rowOf(reopened));
      yield* settled(() => rowMenuOpen(element));
      expect(rowMenuOpen(element)).toBe(true);
      (dom.document.querySelector('[role="menuitem"]') as unknown as { focus: () => void }).focus();
      yield* Deferred.succeed(answered, undefined);
      yield* settled(() => status(element) === "Archived Title 0");
      return element;
    });

  it.effect("closes the menu the user opened again on that row", () =>
    Effect.gen(function* () {
      const element = yield* archiveThenOpenMenuOf(0);
      yield* settled(() => !rowMenuOpen(element));
      expect(rowMenuOpen(element)).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("moves the focus to Undo when it closes that menu", () =>
    Effect.gen(function* () {
      const element = yield* archiveThenOpenMenuOf(0);
      yield* settled(() => dom.document.activeElement?.textContent === "Undo", 50);
      expect(dom.document.activeElement?.textContent).toBe("Undo");
      expect(dom.document.activeElement).toBe(element.querySelector("nav > div > button"));
    }).pipe(Effect.scoped),
  );

  it.effect("leaves open the menu of a row whose Undo fails", () =>
    Effect.gen(function* () {
      const { daemon, element, states } = yield* withSessions();
      rightClick(element, rowOf(0));
      yield* settled(() => rowMenuOpen(element));
      pick(element, "Archive");
      yield* settled(() => status(element) === "Archived Title 0");
      const failed = yield* Deferred.make<void>();
      daemon.answer("pico/loop/archive", () =>
        Deferred.await(failed).pipe(Effect.andThen(Effect.fail(offline))),
      );
      click(element, "nav > div > button");
      Object.assign(states[0] ?? {}, { archived: false });
      yield* daemon.set.states(states as never);
      yield* settled(() => element.querySelector(rowOf(0)) !== null);
      rightClick(element, rowOf(0));
      yield* settled(() => rowMenuOpen(element));
      (dom.document.querySelector('[role="menuitem"]') as unknown as { focus: () => void }).focus();
      yield* Deferred.succeed(failed, undefined);
      yield* settled(() => alert(element) !== undefined);
      yield* settled(() => !rowMenuOpen(element), 50);
      expect(rowMenuOpen(element)).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect("leaves open the menu of another row", () =>
    Effect.gen(function* () {
      const element = yield* archiveThenOpenMenuOf(1);
      yield* settled(() => !rowMenuOpen(element), 50);
      expect(rowMenuOpen(element)).toBe(true);
    }).pipe(Effect.scoped),
  );
});
