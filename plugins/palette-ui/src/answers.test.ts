// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { UiPlugin } from "@usepico/ui/client";
import { dom, key, settle, show, shownIn, sourceOf, type } from "../test/palette.ts";

describe("the search box with answers that change", () => {
  it.effect(
    "selects the first row of the first group when a group that comes first answers after the input has lost and regained the focus",
    () =>
      Effect.gen(function* () {
        const late = sourceOf("acme/late", "late", "Late", {
          search: () =>
            Stream.fromEffect(
              Effect.as(Effect.sleep("100 millis"), [
                { id: "l", label: "Late row", run: Effect.succeed(null) },
              ]),
            ),
        });
        const { element, run } = yield* show({ plugins: [late] });
        yield* run("pico/palette-ui/open");
        for (let step = 0; step < 4; step++) {
          yield* Effect.yieldNow;
          yield* TestClock.adjust("5 millis");
        }
        expect(shownIn(element).map(({ group }) => group)).toStrictEqual(["Commands"]);
        const input = element.querySelector("input");
        input?.dispatchEvent(new dom.FocusEvent("focusout", { bubbles: true }) as never);
        input?.dispatchEvent(new dom.FocusEvent("focusin", { bubbles: true }) as never);
        yield* settle;
        yield* TestClock.adjust("200 millis");
        yield* settle;
        const selected = shownIn(element).flatMap(({ group, rows }) =>
          rows.flatMap((row) => (row.selected ? [`${group}: ${row.text}`] : [])),
        );
        expect(selected).toStrictEqual(["Late: Late row"]);
      }),
  );

  it.effect("holds the rows of a search until its own answer, also for text typed before", () =>
    Effect.gen(function* () {
      const ran: Array<string> = [];
      let asked = 0;
      const slow = sourceOf("acme/slow", "slow", "Slow", {
        search: (query) =>
          query === "a" && ++asked === 1
            ? Stream.make([
                {
                  id: "a",
                  label: "Row a",
                  run: Effect.sync(() => void ran.push("a")).pipe(Effect.as(null)),
                },
              ])
            : Stream.never,
      });
      const { element, run } = yield* show({ plugins: [slow], commands: [] });
      yield* run("pico/palette-ui/open");
      yield* settle;
      type(element, "a");
      yield* settle;
      expect(shownIn(element)[0]?.rows.map((row) => row.text)).toStrictEqual(["Row a"]);
      type(element, "ab");
      yield* settle;
      type(element, "a");
      yield* Effect.yieldNow;
      yield* TestClock.adjust("20 millis");
      key(element, "Enter");
      yield* settle;
      expect(ran).toStrictEqual([]);
      expect(element.querySelector("dialog")?.hasAttribute("open")).toBe(true);
      yield* TestClock.adjust("300 millis");
      yield* settle;
      expect(shownIn(element)[0]?.lines).toStrictEqual(["Loading…"]);
    }),
  );

  it.effect("runs the item of the row that was drawn when its source sends the id again", () =>
    Effect.gen(function* () {
      const ran: Array<string> = [];
      let sent = false;
      const item = (label: string) => ({
        id: "same",
        label,
        run: Effect.sync(() => void ran.push(label)).pipe(Effect.as(null)),
      });
      const twice = sourceOf("acme/twice", "twice", "Twice", {
        search: () =>
          Stream.concat(
            Stream.make([item("First")]),
            Stream.fromEffect(
              Effect.as(
                Effect.sleep("5 millis").pipe(Effect.andThen(Effect.sync(() => (sent = true)))),
                [item("Second")],
              ),
            ),
          ).pipe(Stream.concat(Stream.never)),
      });
      const { element, run } = yield* show({ plugins: [twice] });
      yield* run("pico/palette-ui/open");
      while (!sent) {
        yield* Effect.yieldNow;
        yield* TestClock.adjust("1 millis");
      }
      expect(shownIn(element)[0]?.rows.map((row) => row.text)).toStrictEqual(["First"]);
      key(element, "Enter");
      for (let turn = 0; turn < 10; turn++) yield* Effect.yieldNow;
      yield* settle;
      expect(ran).toStrictEqual(["First"]);
    }),
  );

  it.effect("says no result matches only when every group answered with rows, none of them", () =>
    Effect.gen(function* () {
      const broken = sourceOf("acme/broken", "broken", "Broken", {
        search: () =>
          Stream.fail(new UiPlugin.CommandFailed({ message: "Broken is not available." })),
      });
      const { element, run } = yield* show({ plugins: [broken], commands: [] });
      yield* run("pico/palette-ui/open");
      yield* settle;
      type(element, "zzz");
      yield* settle;
      expect(
        [...element.querySelectorAll("[role=status]")].map((line) => line.textContent),
      ).toStrictEqual(["Broken is not available."]);
    }),
  );

  it.effect(
    "asks a source again every second after it failed, and shows its rows once it answers",
    () =>
      Effect.gen(function* () {
        let tries = 0;
        const back = sourceOf("acme/back", "back", "Back", {
          search: () =>
            Stream.suspend(() =>
              ++tries < 3
                ? Stream.fail(new UiPlugin.CommandFailed({ message: "pico is not connected." }))
                : Stream.make([{ id: "r", label: "Row", run: Effect.succeed(null) }]),
            ),
        });
        const { element, run } = yield* show({ plugins: [back], commands: [] });
        yield* run("pico/palette-ui/open");
        yield* settle;
        expect(shownIn(element)[0]?.lines).toStrictEqual(["pico is not connected."]);
        yield* TestClock.adjust("2 seconds");
        yield* settle;
        expect(shownIn(element)[0]?.rows.map((row) => row.text)).toStrictEqual(["Row"]);
      }),
  );
});
