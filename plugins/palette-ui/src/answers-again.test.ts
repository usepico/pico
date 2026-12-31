// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import type { Element as DomElement } from "happy-dom";
import { UiPlugin } from "@usepico/ui/client";
import { dom, key, settle, show, shownIn, sourceOf } from "../test/palette.ts";

describe("a group that answers again", () => {
  const row = (id: string) => ({ id, label: `Row ${id}`, run: Effect.succeed(null) });
  const again = (second: ReadonlyArray<string>) =>
    sourceOf("acme/live", "live", "Live", {
      search: () =>
        Stream.concat(
          Stream.make([row("a"), row("b"), row("c")]),
          Stream.fromEffect(Effect.as(Effect.sleep("500 millis"), second.map(row))),
        ),
    });
  const selectedIn = (element: Parameters<typeof shownIn>[0]) =>
    shownIn(element)
      .flatMap(({ rows }) => rows.filter((r) => r.selected))
      .map((r) => r.text);

  const movePointerOver = (target: DomElement | undefined) =>
    Effect.gen(function* () {
      target?.dispatchEvent(
        new dom.PointerEvent("pointermove", { pointerType: "mouse", movementX: 4, bubbles: true }),
      );
      yield* settle;
    });

  it.effect("keeps the selection on the row the user moved to", () =>
    Effect.gen(function* () {
      const { element, run } = yield* show({ plugins: [again(["c", "a", "b"])] });
      yield* run("pico/palette-ui/open");
      yield* settle;
      key(element, "ArrowDown");
      yield* settle;
      expect(selectedIn(element)).toStrictEqual(["Row b"]);
      yield* TestClock.adjust("600 millis");
      yield* settle;
      expect(shownIn(element)[0]?.rows[0]?.text).toBe("Row c");
      expect(selectedIn(element)).toStrictEqual(["Row b"]);
    }),
  );

  it.effect(
    "selects the first row when the row the user moved to is gone, then follows each answer",
    () =>
      Effect.gen(function* () {
        const { element, run } = yield* show({ plugins: [again(["c", "a"])] });
        yield* run("pico/palette-ui/open");
        yield* settle;
        key(element, "ArrowDown");
        yield* settle;
        expect(selectedIn(element)).toStrictEqual(["Row b"]);
        yield* TestClock.adjust("600 millis");
        yield* settle;
        expect(selectedIn(element)).toStrictEqual(["Row c"]);
      }),
  );

  it.effect("does not select the row under a pointer that did not move", () =>
    Effect.gen(function* () {
      const { element, run } = yield* show({ plugins: [again(["c", "a", "b"])] });
      yield* run("pico/palette-ui/open");
      yield* settle;
      const rows = Array.from(element.querySelectorAll("[role=option]"));
      rows[1]?.dispatchEvent(new dom.PointerEvent("pointerenter", { pointerType: "mouse" }));
      yield* settle;
      expect(selectedIn(element)).toStrictEqual(["Row a"]);
      yield* TestClock.adjust("600 millis");
      yield* settle;
      expect(selectedIn(element)).toStrictEqual(["Row c"]);
    }),
  );

  it.effect("keeps the selection under a pointer that moved", () =>
    Effect.gen(function* () {
      const { element, run } = yield* show({ plugins: [again(["c", "a", "b"])] });
      yield* run("pico/palette-ui/open");
      yield* settle;
      const rows = Array.from(element.querySelectorAll("[role=option]"));
      yield* movePointerOver(rows[0]);
      rows[1]?.dispatchEvent(new dom.PointerEvent("pointerenter", { pointerType: "mouse" }));
      yield* settle;
      expect(selectedIn(element)).toStrictEqual(["Row b"]);
      yield* TestClock.adjust("600 millis");
      yield* settle;
      expect(selectedIn(element)).toStrictEqual(["Row b"]);
    }),
  );

  it.effect("keeps the selection when a pointer leaves a row that an answer moved away", () =>
    Effect.gen(function* () {
      const { element, run } = yield* show({ plugins: [again(["c", "a", "b"])] });
      yield* run("pico/palette-ui/open");
      yield* settle;
      const rows = Array.from(element.querySelectorAll("[role=option]"));
      yield* movePointerOver(rows[0]);
      rows[1]?.dispatchEvent(new dom.PointerEvent("pointerenter", { pointerType: "mouse" }));
      yield* settle;
      expect(selectedIn(element)).toStrictEqual(["Row b"]);
      rows[1]?.dispatchEvent(new dom.PointerEvent("pointerleave", { pointerType: "mouse" }));
      yield* settle;
      expect(selectedIn(element)).toStrictEqual(["Row b"]);
    }),
  );

  it.effect("keeps the selection when an answer slides another row under a resting pointer", () =>
    Effect.gen(function* () {
      const { element, run } = yield* show({ plugins: [again(["b", "c", "a"])] });
      yield* run("pico/palette-ui/open");
      yield* settle;
      const before = Array.from(element.querySelectorAll("[role=option]"));
      yield* movePointerOver(before[1]);
      before[1]?.dispatchEvent(new dom.PointerEvent("pointerenter", { pointerType: "mouse" }));
      yield* settle;
      expect(selectedIn(element)).toStrictEqual(["Row b"]);
      yield* TestClock.adjust("600 millis");
      yield* settle;
      const after = Array.from(element.querySelectorAll("[role=option]"));
      expect(shownIn(element)[0]?.rows.map((r) => r.text)).toStrictEqual([
        "Row b",
        "Row c",
        "Row a",
      ]);
      after[1]?.dispatchEvent(new dom.PointerEvent("pointerenter", { pointerType: "mouse" }));
      yield* settle;
      expect(selectedIn(element)).toStrictEqual(["Row b"]);
    }),
  );

  it.effect(
    "keeps the first row selected when rows arrive above a pointer that moved only in it",
    () =>
      Effect.gen(function* () {
        const { element, run } = yield* show({ plugins: [again(["x", "y", "a", "b", "c"])] });
        yield* run("pico/palette-ui/open");
        yield* settle;
        yield* movePointerOver(element.querySelector("[role=option]") ?? undefined);
        yield* TestClock.adjust("600 millis");
        yield* settle;
        const after = Array.from(element.querySelectorAll("[role=option]"));
        after[1]?.dispatchEvent(new dom.PointerEvent("pointerenter", { pointerType: "mouse" }));
        yield* settle;
        expect(selectedIn(element)).toStrictEqual(["Row x"]);
      }),
  );

  it.effect("selects the row of the first pointer event after the arrow keys or a new search", () =>
    Effect.gen(function* () {
      const { element, run } = yield* show({ plugins: [again(["b", "c", "a"])] });
      yield* run("pico/palette-ui/open");
      yield* settle;
      yield* movePointerOver(element.querySelector("[role=option]") ?? undefined);
      yield* TestClock.adjust("600 millis");
      yield* settle;
      key(element, "ArrowDown");
      yield* settle;
      expect(selectedIn(element)).toStrictEqual(["Row c"]);
      const rows = Array.from(element.querySelectorAll("[role=option]"));
      yield* movePointerOver(rows[0]);
      expect(selectedIn(element)).toStrictEqual(["Row b"]);
    }),
  );

  it.effect("changes no row id when a source fails the same way each second", () =>
    Effect.gen(function* () {
      const bad = sourceOf("acme/bad", "bad", "Bad", {
        search: () => Stream.fail(new UiPlugin.CommandFailed({ message: "Locked." })),
      });
      const { element, run } = yield* show({ plugins: [bad] });
      yield* run("pico/palette-ui/open");
      yield* settle;
      const id = () => element.querySelector("input")?.getAttribute("aria-activedescendant");
      const before = id();
      yield* TestClock.adjust("3 seconds");
      yield* settle;
      expect(before).toBeTruthy();
      expect(id()).toBe(before);
    }),
  );
  it.effect("keeps the selection after the focus left the input and came back", () =>
    Effect.gen(function* () {
      const { element, run } = yield* show({ plugins: [again(["c", "a", "b"])] });
      yield* run("pico/palette-ui/open");
      yield* settle;
      key(element, "ArrowDown");
      yield* settle;
      const input = element.querySelector("input");
      input?.dispatchEvent(new dom.FocusEvent("focusout", { bubbles: true }) as never);
      yield* settle;
      input?.dispatchEvent(new dom.FocusEvent("focusin", { bubbles: true }) as never);
      yield* settle;
      expect(selectedIn(element)).toStrictEqual(["Row b"]);
      yield* TestClock.adjust("600 millis");
      yield* settle;
      expect(selectedIn(element)).toStrictEqual(["Row b"]);
    }),
  );

  it.effect("runs the latest answer when the item presentation is unchanged", () =>
    Effect.gen(function* () {
      const ran: Array<string> = [];
      const item = (version: string) => ({
        id: "same",
        label: "Row",
        run: Effect.sync(() => {
          ran.push(version);
          return null;
        }),
      });
      const live = sourceOf("acme/live", "live", "Live", {
        search: () =>
          Stream.concat(
            Stream.make([item("old")]),
            Stream.fromEffect(Effect.as(Effect.sleep("2 seconds"), [item("new")])),
          ),
      });
      const { element, run } = yield* show({ plugins: [live] });
      yield* run("pico/palette-ui/open");
      yield* settle;
      yield* TestClock.adjust("2 seconds");
      yield* settle;
      key(element, "Enter");
      yield* settle;
      expect(ran).toStrictEqual(["new"]);
    }),
  );

  it.effect("shows the last of two answers that reach the list together", () =>
    Effect.gen(function* () {
      const item = (label: string) => ({ id: "same", label, run: Effect.succeed(null) });
      const live = sourceOf("acme/live", "live", "Live", {
        search: () =>
          Stream.concat(
            Stream.make([item("A")]),
            Stream.concat(
              Stream.fromEffect(Effect.as(Effect.sleep("2 seconds"), [item("B")])),
              Stream.make([item("A")]),
            ),
          ),
      });
      const { element, run } = yield* show({ plugins: [live] });
      yield* run("pico/palette-ui/open");
      yield* settle;
      yield* TestClock.adjust("2 seconds");
      yield* settle;
      expect(shownIn(element)[0]?.rows[0]?.text).toBe("A");
    }),
  );
});
