// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { pressKey, settled, typeInto } from "@usepico/composer-ui/testing";
import {
  a,
  chips,
  focus,
  listbox,
  marker,
  options,
  rows,
  window,
  chipsAre,
} from "../test/popup.ts";
import { choice, wordsPopup } from "../test/popup.ts";

describe("the list of a popup when its answers change", () => {
  it.effect(
    "keeps the active row the same row, by its id, when rows arrive before it, so that Enter takes what the user saw and a screen reader is told of no change",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", () => ({
          rows: [choice("fast choice"), choice("slow choice")],
          later: {
            rows: [choice("early"), choice("fast choice"), choice("slow choice")],
            after: "300 millis",
          },
        }));
        const { show, drafts } = yield* window(plugin);
        const { field, element } = yield* show(a);
        focus(field);
        typeInto(field, "@c");
        yield* settled(() => options().length === 2);
        const active = () =>
          document.getElementById(field.getAttribute("aria-activedescendant") ?? "")?.textContent;
        expect(active()).toBe("fast choice");
        const named = field.getAttribute("aria-activedescendant");
        yield* TestClock.adjust("400 millis");
        yield* settled(() => options().length === 3);
        expect(active()).toBe("fast choice");
        expect(field.getAttribute("aria-activedescendant")).toBe(named);
        expect(document.querySelector('[aria-selected="true"]')?.textContent).toBe("fast choice");
        pressKey(field, "Enter");
        yield* chipsAre(element, 1);
        expect((yield* drafts.of(a)).text).toBe(`${marker("fast choice")} `);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the row the user moved to when rows arrive before it", () =>
    Effect.gen(function* () {
      const { plugin } = wordsPopup("acme/words-ui", () => ({
        rows: [choice("one"), choice("two")],
        later: { rows: [choice("zero"), choice("one"), choice("two")], after: "300 millis" },
      }));
      const { show } = yield* window(plugin);
      const { field } = yield* show(a);
      focus(field);
      typeInto(field, "@c");
      yield* settled(() => options().length === 2);
      pressKey(field, "ArrowDown");
      yield* TestClock.adjust("400 millis");
      yield* settled(() => options().length === 3);
      expect(document.querySelector('[aria-selected="true"]')?.textContent).toBe("two");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "closes a list that is on its way on Escape, lets the page have the key, and keeps that @ closed when the rows come",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", () => ({
          ...rows("kelp"),
          after: "500 millis",
        }));
        const { show } = yield* window(plugin);
        const { field } = yield* show(a);
        focus(field);
        typeInto(field, "@k");
        expect(listbox()).toBeNull();
        expect(pressKey(field, "Escape")).toBe(false);
        yield* TestClock.adjust("800 millis");
        expect(listbox()).toBeNull();
        expect(options()).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "looks again at once when a popup's rows are bad, and a key that waited goes on to the next popup",
    () =>
      Effect.gen(function* () {
        const bad = wordsPopup("acme/a-bad-ui", () => ({
          rows: [{ id: 1 } as never],
          after: "50 millis",
        }));
        const good = wordsPopup("acme/b-good-ui", () => rows("kelp"));
        const { show, daemon, drafts } = yield* window(bad.plugin, good.plugin);
        const { field, element } = yield* show(a);
        focus(field);
        typeInto(field, "@k");
        expect(pressKey(field, "Enter")).toBe(true);
        yield* TestClock.adjust("100 millis");
        yield* chipsAre(element, 1);
        expect(daemon.sent).toHaveLength(0);
        expect((yield* drafts.of(a)).text).toBe(`${marker("kelp")} `);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends the text on a waiting Enter when a popup's rows are bad and no other popup opens",
    () =>
      Effect.gen(function* () {
        const bad = wordsPopup("acme/a-bad-ui", () => ({
          rows: [{ id: 1 } as never],
          after: "50 millis",
        }));
        const { show, daemon } = yield* window(bad.plugin);
        const { field } = yield* show(a);
        focus(field);
        typeInto(field, "@k");
        pressKey(field, "Enter");
        yield* TestClock.adjust("100 millis");
        yield* settled(() => daemon.sent.length === 1);
        expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["@k"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "looks again at once when rows are bad and no key waits, so that the next popup lists its rows",
    () =>
      Effect.gen(function* () {
        const bad = wordsPopup("acme/a-bad-ui", () => ({
          rows: [{ id: 1 } as never],
          after: "50 millis",
        }));
        const good = wordsPopup("acme/b-good-ui", () => rows("kelp"));
        const { show } = yield* window(bad.plugin, good.plugin);
        const { field } = yield* show(a);
        focus(field);
        typeInto(field, "@k");
        yield* TestClock.adjust("100 millis");
        yield* settled(() => options().length === 1);
        expect(options()).toStrictEqual(["kelp"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives the next popup only the time a key has left, so that a key waits one second in all",
    () =>
      Effect.gen(function* () {
        const bad = wordsPopup("acme/a-bad-ui", () => ({
          rows: [{ id: 1 } as never],
          after: "700 millis",
        }));
        const good = wordsPopup("acme/b-good-ui", () => ({ ...rows("kelp"), after: "600 millis" }));
        const { show, daemon } = yield* window(bad.plugin, good.plugin);
        const { field, element } = yield* show(a);
        focus(field);
        typeInto(field, "@k");
        pressKey(field, "Enter");
        yield* TestClock.adjust("1100 millis");
        yield* settled(() => daemon.sent.length === 1);
        expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["@k"]);
        expect(chips(element)).toHaveLength(0);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves Escape to the page and the @ open when the answer has no rows, so that a corrected word lists its rows",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", ({ query }) =>
          query === "zzz" ? { rows: [] } : rows("kelp"),
        );
        const { show } = yield* window(plugin);
        const { field } = yield* show(a);
        focus(field);
        typeInto(field, "@zzz");
        yield* TestClock.adjust("300 millis");
        expect(listbox()).toBeNull();
        expect(pressKey(field, "Escape")).toBe(false);
        typeInto(field, "@k");
        yield* settled(() => options().length === 1);
        expect(options()).toHaveLength(1);
      }).pipe(Effect.scoped),
  );
});
