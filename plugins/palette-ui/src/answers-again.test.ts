// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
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

  it.effect("selects the first row when it answers again under a pointer that did not move", () =>
    Effect.gen(function* () {
      const { element, run } = yield* show({ plugins: [again(["c", "a", "b"])] });
      yield* run("pico/palette-ui/open");
      yield* settle;
      const rows = Array.from(element.querySelectorAll("[role=option]"));
      rows[1]?.dispatchEvent(new dom.PointerEvent("pointerenter", { pointerType: "mouse" }));
      yield* settle;
      expect(selectedIn(element)).toStrictEqual(["Row b"]);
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
      rows[1]?.dispatchEvent(new dom.PointerEvent("pointerenter", { pointerType: "mouse" }));
      rows[1]?.dispatchEvent(
        new dom.PointerEvent("pointermove", { pointerType: "mouse", bubbles: true }),
      );
      yield* settle;
      yield* TestClock.adjust("600 millis");
      yield* settle;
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
});
