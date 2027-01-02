// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { ComposerUi, PopupHandler } from "@usepico/composer-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import * as TestClock from "effect/testing/TestClock";
import { warningsInto } from "@usepico/kernel/testing";
import {
  fieldText,
  pressEnter,
  pressKey,
  sessionId,
  settled,
  typeInto,
} from "@usepico/composer-ui/testing";
import { a, focus, listbox, marker, options, rows, window, chipsAre } from "../test/popup.ts";
import { choice, wordsAt, wordsPopup } from "../test/popup.ts";

describe("the list of a popup when the field changes under it", () => {
  it.effect(
    "drops a waiting Enter when another session's draft takes the field, and sends nothing",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", () => "never");
        const { show, daemon, drafts } = yield* window(plugin);
        const other = sessionId(2);
        yield* drafts.update(other, (draft) => ({ ...draft, text: "the other draft" }));
        const { field, switchTo } = yield* show(a);
        focus(field);
        typeInto(field, "@x");
        pressEnter(field, {});
        switchTo(other);
        yield* settled(() => fieldText(field) === "the other draft");
        yield* TestClock.adjust("2 seconds");
        expect(daemon.sent).toHaveLength(0);
        expect(fieldText(field)).toBe("the other draft");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks again for the range of a text that another view changed, and picks into that range",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", ({ from }) => ({
          ...rows("kelp"),
          ...(from === 0 ? {} : { after: "300 millis" }),
        }));
        const { show, drafts } = yield* window(plugin);
        const { field, element } = yield* show(a);
        focus(field);
        typeInto(field, "@k");
        yield* settled(() => options().length === 1);
        yield* drafts.update(a, (draft) => ({ ...draft, text: "zz @k" }));
        yield* settled(() => fieldText(field) === "zz @k");
        expect(options()).toStrictEqual([]);
        yield* TestClock.adjust("400 millis");
        yield* settled(() => options().length === 1);
        (document.querySelector('[role="option"]') as HTMLElement).click();
        yield* chipsAre(element, 1);
        expect((yield* drafts.of(a)).text).toBe(`zz ${marker("kelp")} `);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the list closed for an @ after Escape, through a blur, a return of the caret and a change before it, until the @ is deleted",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", () => rows("kelp"));
        const { show } = yield* window(plugin);
        const { field } = yield* show(a);
        focus(field);
        typeInto(field, "@k");
        yield* settled(() => options().length === 1);
        pressKey(field, "Escape");
        expect(listbox()).toBeNull();
        (field as unknown as { blur: () => void }).blur();
        focus(field);
        yield* TestClock.adjust("1 second");
        expect(listbox()).toBeNull();
        typeInto(field, "zz @k");
        yield* TestClock.adjust("1 second");
        expect(listbox()).toBeNull();
        typeInto(field, "zz k");
        typeInto(field, "zz @k");
        yield* settled(() => options().length === 1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "tells a line that the list is loading or a group failed to a status beside the listbox",
    () =>
      Effect.gen(function* () {
        const line = { id: "notes!", label: "Notes could not be searched.", group: "Notes" };
        const { plugin } = wordsPopup("acme/words-ui", () => ({
          rows: [line, choice("kelp", "Words")],
        }));
        const { show } = yield* window(plugin);
        const { field } = yield* show(a);
        focus(field);
        typeInto(field, "@");
        yield* settled(() => options().length === 1);
        expect([...document.querySelectorAll('[role="listbox"] [role="status"]')]).toHaveLength(0);
        expect(document.querySelector('[role="status"]')?.textContent).toBe(line.label);
        expect(
          [...document.querySelectorAll('[role="listbox"] p')].map((p) =>
            p.getAttribute("aria-hidden"),
          ),
        ).toStrictEqual(["true"]);
      }).pipe(Effect.scoped),
  );
  it.effect(
    "asks for the rows of the session that took the field, also when its draft holds the same range",
    () =>
      Effect.gen(function* () {
        const { plugin, asked } = wordsPopup("acme/words-ui", () => rows("kelp"));
        const { show, drafts } = yield* window(plugin);
        const other = sessionId(2);
        yield* drafts.update(other, (draft) => ({ ...draft, text: "@k" }));
        const { field, switchTo } = yield* show(a);
        focus(field);
        typeInto(field, "@k");
        yield* settled(() => options().length === 1);
        expect(asked).toHaveLength(1);
        switchTo(other);
        yield* settled(() => asked.length === 2);
        expect(fieldText(field)).toBe("@k");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks for the rows of the session its draft moved to, with the same text and the popup open",
    () =>
      Effect.gen(function* () {
        const { plugin, askedOf } = wordsPopup("acme/words-ui", () => rows("kelp"));
        const { show, drafts } = yield* window(plugin);
        const { field, switchTo } = yield* show(a);
        focus(field);
        typeInto(field, "@k");
        yield* settled(() => options().length === 1);
        const moved = sessionId(2);
        yield* drafts.move(a, moved);
        switchTo(moved);
        yield* settled(() => askedOf.length === 2);
        expect(askedOf).toStrictEqual([a, moved]);
        expect(fieldText(field)).toBe("@k");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "skips a popup that another plugin lists, with a warning that names the plugin that listed it",
    () =>
      Effect.gen(function* () {
        const warnings: Array<string> = [];
        const type = "acme/other-ui/popup";
        const owner = UiPlugin.define(
          UiPlugin.api("acme/other-ui", { features: [PopupHandler(type)] }),
          {
            features: PopupHandler(type).toLayer({
              open: wordsAt,
              rows: () => Stream.make([choice("kelp")]),
            }),
            hooks: [],
          },
        );
        const lister = UiPlugin.define(UiPlugin.api("acme/lister-ui", {}), {
          hooks: [ComposerUi.hooks.popups.on("extend", (all) => [...all, { type: type as never }])],
        });
        const { show } = yield* window(owner, lister).pipe(Effect.provide(warningsInto(warnings)));
        const { field } = yield* show(a);
        focus(field);
        typeInto(field, "@k");
        yield* TestClock.adjust("1 second");
        expect(listbox()).toBeNull();
        expect(warnings.filter((line) => line.includes("acme/lister-ui"))).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the active row where it is when a later list adds rows before it, and draws the marks of a label",
    () =>
      Effect.gen(function* () {
        const marked = { ...choice("harbor-review", "Skills"), marks: [[0, 6]] as const };
        const { plugin } = wordsPopup("acme/words-ui", () => ({
          rows: [marked, choice("kelp", "Skills")],
          later: {
            rows: [choice("README.md", "Files"), marked, choice("kelp", "Skills")],
            after: "300 millis",
          },
        }));
        const { show } = yield* window(plugin);
        const { field } = yield* show(a);
        focus(field);
        typeInto(field, "@");
        yield* settled(() => options().length === 2);
        pressKey(field, "ArrowDown");
        expect(document.querySelector('[role="option"][aria-selected="true"]')?.textContent).toBe(
          "kelp",
        );
        expect(
          [...document.querySelectorAll('[role="option"] mark')].map((mark) => mark.textContent),
        ).toStrictEqual(["harbor"]);
        yield* TestClock.adjust("400 millis");
        yield* settled(() => options().length === 3);
        expect(options()).toStrictEqual(["README.md", "harbor-review", "kelp"]);
        expect(document.querySelector('[role="option"][aria-selected="true"]')?.textContent).toBe(
          "kelp",
        );
      }).pipe(Effect.scoped),
  );

  it.effect("skips a popup whose marks leave the label, overlap or run backwards", () =>
    Effect.gen(function* () {
      const warnings: Array<string> = [];
      const bad = [
        [[0, 99]],
        [
          [0, 3],
          [2, 4],
        ],
        [[3, 1]],
        [[1.5, 2]],
      ] as const;
      const popups = bad.map((marks, at) =>
        wordsPopup(`acme/marks${at}-ui`, () => ({
          rows: [{ ...choice("harbor"), marks } as never],
        })),
      );
      const good = wordsPopup("acme/words-ui", () => rows("kelp"));
      const { show } = yield* window(...popups.map(({ plugin }) => plugin), good.plugin).pipe(
        Effect.provide(warningsInto(warnings)),
      );
      const { field } = yield* show(a);
      focus(field);
      for (const text of ["@", "@k", "@ke", "@kel", "@kelp"]) {
        typeInto(field, text);
        yield* settled(() => options().length === 1);
      }
      expect(options()).toStrictEqual(["kelp"]);
      expect(warnings.map((line) => line.split(":")[0]).toSorted()).toStrictEqual(
        bad.map((_, at) => `acme/marks${at}-ui`),
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the highlight on the row that was first when rows come before it, though the user has not moved",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", () => ({
          rows: [choice("kelp", "Files")],
          later: {
            rows: [choice("harbor", "Skills"), choice("kelp", "Files")],
            after: "300 millis",
          },
        }));
        const { show } = yield* window(plugin);
        const { field } = yield* show(a);
        focus(field);
        typeInto(field, "@");
        yield* settled(() => options().length === 1);
        const active = () =>
          document.querySelector('[role="option"][aria-selected="true"]')?.textContent;
        expect(active()).toBe("kelp");
        yield* TestClock.adjust("400 millis");
        yield* settled(() => options().length === 2);
        expect(active()).toBe("kelp");
      }).pipe(Effect.scoped),
  );
});
