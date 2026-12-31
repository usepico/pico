// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { warningsInto } from "@usepico/kernel/testing";
import {
  fieldText,
  pressEnter,
  pressKey,
  settled,
  typeAfter,
  typeInto,
} from "@usepico/composer-ui/testing";
import {
  a,
  chips,
  dom,
  focus,
  listbox,
  marker,
  options,
  rows,
  undone,
  window,
} from "../test/popup.ts";
import { choice, wordsPopup, chipsAre } from "../test/popup.ts";

describe("the list a popup opens over the message field", () => {
  it.effect(
    "lists the rows with their group headings, takes Up, Down and Enter, and picks the row as a chip that the draft holds as its marker",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", () => ({
          rows: [choice("harbor", "Words"), choice("kelp", "Words"), choice("tide", "More")],
        }));
        const { show, drafts } = yield* window(plugin);
        const { field, element } = yield* show(a);
        focus(field);
        typeInto(field, "see @");
        yield* settled(() => listbox() !== null);
        expect(options()).toStrictEqual(["harbor", "kelp", "tide"]);
        expect(
          [...document.querySelectorAll('[role="group"]')].map((g) => g.getAttribute("aria-label")),
        ).toStrictEqual(["Words", "More"]);
        expect(pressKey(field, "ArrowDown")).toBe(true);
        expect(pressKey(field, "ArrowDown")).toBe(true);
        expect(pressKey(field, "ArrowUp")).toBe(true);
        expect(pressKey(field, "Enter")).toBe(true);
        yield* chipsAre(element, 1);
        expect(chips(element).map((chip) => chip.getAttribute("aria-label"))).toStrictEqual([
          "kelp",
        ]);
        expect((yield* drafts.of(a)).text).toBe(`see ${marker("kelp")} `);
        expect(listbox()).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "decides Enter in the task of its keydown: a letter and Enter typed in one task pick the row the popup answers later, and send nothing",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", () => ({
          ...rows("kelp"),
          after: "50 millis",
        }));
        const { show, daemon, drafts } = yield* window(plugin);
        const { field, element } = yield* show(a);
        focus(field);
        typeInto(field, "@kel");
        expect(pressKey(field, "Enter")).toBe(true);
        yield* chipsAre(element, 1);
        expect(daemon.sent).toHaveLength(0);
        expect((yield* drafts.of(a)).text).toBe(`${marker("kelp")} `);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends the text on Enter when the new text matches nothing, also when the key comes before the popup answers",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", ({ query }) =>
          query === "kelp" ? rows("kelp") : { rows: [], after: "50 millis" },
        );
        const { show, daemon } = yield* window(plugin);
        const { field } = yield* show(a);
        focus(field);
        typeInto(field, "@kelp");
        yield* settled(() => options().length === 1);
        typeInto(field, "@kelpx");
        pressEnter(field, {});
        yield* settled(() => daemon.sent.length === 1);
        expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["@kelpx"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends the text after one second of a key that waits for a source which never answers, shows that it loads after 200 ms, and gives up a Tab",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", () => "never");
        const { show, daemon } = yield* window(plugin);
        const { field } = yield* show(a);
        focus(field);
        typeInto(field, "@kelp");
        pressEnter(field, {});
        expect(listbox()).toBeNull();
        yield* TestClock.adjust("250 millis");
        expect(listbox()?.textContent).toBe("Loading\u2026");
        yield* TestClock.adjust("700 millis");
        expect(daemon.sent).toHaveLength(0);
        yield* TestClock.adjust("100 millis");
        yield* settled(() => daemon.sent.length === 1);
        expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["@kelp"]);

        typeInto(field, "@kelp again");
        yield* settled(() => fieldText(field) === "@kelp again");
        typeInto(field, "@tab");
        expect(pressKey(field, "Tab")).toBe(true);
        yield* TestClock.adjust("1100 millis");
        expect(daemon.sent).toHaveLength(1);
        expect(fieldText(field)).toBe("@tab");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "cancels a key that waits when the user types or clicks, and keeps the typed text",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", () => ({
          ...rows("kelp"),
          after: "300 millis",
        }));
        const { show, daemon, drafts } = yield* window(plugin);
        const { field, element } = yield* show(a);
        focus(field);
        typeInto(field, "@ke");
        pressEnter(field, {});
        typeInto(field, "@kel");
        yield* TestClock.adjust("2 seconds");
        yield* settled(() => options().length === 1);
        expect(daemon.sent).toHaveLength(0);
        expect(chips(element)).toHaveLength(0);
        expect((yield* drafts.of(a)).text).toBe("@kel");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "swallows the repeats of a held Enter after it picked, so that none sends the text",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", () => rows("kelp"));
        const { show, daemon } = yield* window(plugin);
        const { field, element } = yield* show(a);
        focus(field);
        typeInto(field, "@k");
        yield* settled(() => options().length === 1);
        pressEnter(field, {});
        pressEnter(field, { repeat: true });
        pressEnter(field, { repeat: true });
        yield* chipsAre(element, 1);
        yield* TestClock.adjust("1 second");
        expect(daemon.sent).toHaveLength(0);
      }).pipe(Effect.scoped),
  );

  it.effect("takes no key during a composition and does not recompute the list until it ends", () =>
    Effect.gen(function* () {
      const { plugin, asked } = wordsPopup("acme/words-ui", () => rows("kelp"));
      const { show, daemon } = yield* window(plugin);
      const { field, element } = yield* show(a);
      focus(field);
      typeInto(field, "@k");
      yield* settled(() => options().length === 1);
      expect(pressEnter(field, { isComposing: true, keyCode: 229 })).toBe(false);
      expect(pressKey(field, "ArrowDown", { isComposing: true, keyCode: 229 })).toBe(false);
      expect(pressKey(field, "Escape", { isComposing: true, keyCode: 229 })).toBe(false);
      expect(options()).toHaveLength(1);
      expect(chips(element)).toHaveLength(0);
      expect(daemon.sent).toHaveLength(0);
      expect(asked).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "closes only the list on Escape, keeps it closed for that @ while typing on, and opens it for the next @",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", () => rows("kelp"));
        const { show } = yield* window(plugin);
        const { field } = yield* show(a);
        focus(field);
        expect(pressKey(field, "Escape")).toBe(false);
        typeInto(field, "@k");
        yield* settled(() => listbox() !== null);
        expect(pressKey(field, "Escape")).toBe(true);
        expect(listbox()).toBeNull();
        typeInto(field, "@ke");
        yield* TestClock.adjust("300 millis");
        expect(listbox()).toBeNull();
        typeInto(field, "@ke @");
        yield* settled(() => listbox() !== null);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the rows of the earlier range, which cannot be chosen, for 200 ms, and then says it loads until the new rows come",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", ({ query }) =>
          query === "k" ? rows("kelp") : { ...rows("kelp", "kite"), after: "600 millis" },
        );
        const { show, daemon, drafts } = yield* window(plugin);
        const { field, element } = yield* show(a);
        focus(field);
        typeInto(field, "@k");
        yield* settled(() => options().length === 1);
        typeInto(field, "@ki");
        yield* TestClock.adjust("100 millis");
        expect(listbox()?.textContent).toBe("kelp");
        expect(options()).toStrictEqual([]);
        expect(listbox()?.getAttribute("aria-hidden")).toBe("true");
        expect(field.hasAttribute("aria-activedescendant")).toBe(false);
        (listbox()?.firstElementChild as HTMLElement | null)?.click();
        expect(chips(element)).toHaveLength(0);
        yield* TestClock.adjust("150 millis");
        expect(listbox()?.textContent).toBe("Loading\u2026");
        expect(listbox()?.getAttribute("aria-hidden")).toBeNull();
        yield* TestClock.adjust("400 millis");
        yield* settled(() => options().length === 2);
        expect(options()).toStrictEqual(["kelp", "kite"]);
        expect(daemon.sent).toHaveLength(0);
        expect((yield* drafts.of(a)).text).toBe("@ki");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "replaces the range the text has at the pick, also for a click, and one undo brings back the text the user typed",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", () => rows("kelp"));
        const { show, drafts } = yield* window(plugin);
        const { field, element } = yield* show(a);
        focus(field);
        typeInto(field, "hi @k");
        yield* settled(() => options().length === 1);
        typeInto(field, "hi @ke");
        yield* settled(() => options().length === 1);
        (document.querySelector('[role="option"]') as HTMLElement).click();
        yield* chipsAre(element, 1);
        expect((yield* drafts.of(a)).text).toBe(`hi ${marker("kelp")} `);
        undone(field);
        yield* chipsAre(element, 0);
        expect((yield* drafts.of(a)).text).toBe("hi @ke");
        expect(fieldText(field)).toBe("hi @ke");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives the field the attributes of a combobox while the list shows its rows, and takes them away with the list",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", () => rows("harbor", "kelp"));
        const { show } = yield* window(plugin);
        const { field } = yield* show(a);
        focus(field);
        const names = ["aria-expanded", "aria-controls", "aria-activedescendant", "aria-haspopup"];
        expect(names.map((name) => field.getAttribute(name))).toStrictEqual([
          null,
          null,
          null,
          null,
        ]);
        typeInto(field, "@");
        yield* settled(() => listbox() !== null);
        const [first] = [...document.querySelectorAll('[role="option"]')];
        expect(field.getAttribute("aria-expanded")).toBe("true");
        expect(field.getAttribute("aria-haspopup")).toBe("listbox");
        expect(field.getAttribute("aria-controls")).toBe(listbox()?.id);
        expect(field.getAttribute("aria-activedescendant")).toBe(first?.id);
        expect(first?.getAttribute("aria-selected")).toBe("true");
        pressKey(field, "ArrowDown");
        const [again, second] = [...document.querySelectorAll('[role="option"]')];
        expect(field.getAttribute("aria-activedescendant")).toBe(second?.id);
        expect([
          again?.getAttribute("aria-selected"),
          second?.getAttribute("aria-selected"),
        ]).toStrictEqual(["false", "true"]);
        pressKey(field, "Escape");
        expect(names.map((name) => field.getAttribute(name))).toStrictEqual([
          null,
          null,
          null,
          null,
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the list of the composer that has the focus, and none of the other composer of the same session",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", () => rows("kelp"));
        const { show } = yield* window(plugin);
        const one = yield* show(a);
        const two = yield* show(a);
        focus(two.field);
        typeInto(two.field, "@k");
        yield* settled(() => listbox() !== null);
        expect(document.querySelectorAll('[role="listbox"]:not([hidden])')).toHaveLength(1);
        expect(two.field.getAttribute("aria-controls")).toBe(listbox()?.id);
        expect(one.field.hasAttribute("aria-controls")).toBe(false);
        focus(one.field);
        yield* settled(() => two.field.getAttribute("aria-controls") === null);
        yield* settled(() => one.field.getAttribute("aria-controls") !== null);
        expect(document.querySelectorAll('[role="listbox"]:not([hidden])')).toHaveLength(1);
        expect(one.field.getAttribute("aria-controls")).toBe(listbox()?.id);
      }).pipe(Effect.scoped),
  );

  it.effect("removes the list from the document with its field", () =>
    Effect.gen(function* () {
      const { plugin } = wordsPopup("acme/words-ui", () => rows("kelp"));
      const { show } = yield* window(plugin);
      const one = yield* show(a);
      expect(document.querySelectorAll('[role="listbox"]')).toHaveLength(1);
      one.close();
      yield* settled(() => document.querySelectorAll('[role="listbox"]').length === 0);
      expect(document.querySelectorAll('[role="listbox"]')).toHaveLength(0);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "skips a popup that throws in open or in rows, answers nothing, a string or a range with a field missing, a range outside the text, a range that ends before it starts or malformed rows, with one warning that names its plugin, and the field stays usable",
    () =>
      Effect.gen(function* () {
        const warnings: Array<string> = [];
        const bad = [
          wordsPopup("acme/throws-ui", () => rows("x"), {
            open: () => {
              throw new Error("boom");
            },
          }),
          wordsPopup("acme/outside-ui", () => rows("x"), {
            open: ({ text }) => ({ from: 0, to: text.length + 5, query: "", next: "" }),
          }),
          wordsPopup("acme/backwards-ui", () => rows("x"), {
            open: ({ caret }) => ({ from: caret, to: 0, query: "", next: "" }),
          }),
          wordsPopup("acme/undefined-ui", () => rows("x"), { open: () => undefined as never }),
          wordsPopup("acme/string-ui", () => rows("x"), { open: () => "@k" as never }),
          wordsPopup("acme/missing-ui", () => rows("x"), {
            open: ({ caret }) => ({ from: 0, to: caret, query: "" }) as never,
          }),
          wordsPopup("acme/rows-ui", () => ({ rows: [{ id: 1 } as never] })),
          wordsPopup("acme/rows-throws-ui", () => {
            throw new Error("boom");
          }),
        ];
        const good = wordsPopup("acme/words-ui", () => rows("kelp"));
        const { show, daemon } = yield* window(
          ...bad.map(({ plugin }) => plugin),
          good.plugin,
        ).pipe(Effect.provide(warningsInto(warnings)));
        const { field } = yield* show(a);
        focus(field);
        for (const text of ["@", "@k", "@ke"]) {
          typeInto(field, text);
          yield* settled(() => options().length === 1);
        }
        expect(options()).toStrictEqual(["kelp"]);
        expect(warnings.map((line) => line.split(":")[0]).toSorted()).toStrictEqual([
          "acme/backwards-ui",
          "acme/missing-ui",
          "acme/outside-ui",
          "acme/rows-throws-ui",
          "acme/rows-ui",
          "acme/string-ui",
          "acme/throws-ui",
          "acme/undefined-ui",
        ]);
        pressKey(field, "Escape");
        typeInto(field, "plain");
        pressEnter(field, {});
        yield* settled(() => daemon.sent.length === 1);
        expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["plain"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the undo history of the view that picks, and shows the chip in the other view of the same session",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", () => rows("kelp"));
        const { show, drafts } = yield* window(plugin);
        const one = yield* show(a);
        const two = yield* show(a);
        focus(one.field);
        typeInto(one.field, "hi @k");
        yield* settled(() => options().length === 1);
        pressKey(one.field, "Enter");
        yield* chipsAre(two.element, 1);
        expect(chips(one.element)).toHaveLength(1);
        yield* settled(() => fieldText(two.field) === "hi @kelp ");
        undone(one.field);
        yield* chipsAre(one.element, 0);
        expect(fieldText(one.field)).toBe("hi @k");
        yield* chipsAre(two.element, 0);
        expect((yield* drafts.of(a)).text).toBe("hi @k");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not recompute the list while a composition goes on, and finds the range when it ends",
    () =>
      Effect.gen(function* () {
        const { plugin, asked } = wordsPopup("acme/words-ui", () => rows("kelp"));
        const { show } = yield* window(plugin);
        const { field } = yield* show(a);
        focus(field);
        field.dispatchEvent(new dom.Event("compositionstart", { bubbles: true }));
        typeInto(field, "@k");
        yield* TestClock.adjust("100 millis");
        expect(asked).toHaveLength(0);
        expect(listbox()).toBeNull();
        field.dispatchEvent(new dom.Event("compositionend", { bubbles: true }));
        yield* settled(() => options().length === 1);
        expect(asked.map(({ query }) => query)).toStrictEqual(["k"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "draws the chips of a message that could not be sent in its unsent message, and sent the marker",
    () =>
      Effect.gen(function* () {
        const { show, drafts, daemon } = yield* window();
        yield* drafts.update(a, (draft) => ({ ...draft, text: `see ${marker("harbor")}` }));
        const { field, element } = yield* show(a);
        yield* daemon.answerNext({ _tag: "NoSession" });
        pressEnter(field, {});
        yield* settled(
          () => element.querySelector('[aria-label="Unsent message"] [data-mention]') !== null,
        );
        expect(daemon.sent.map(({ text }) => text)).toStrictEqual([`see ${marker("harbor")}`]);
        expect(
          element
            .querySelector('[aria-label="Unsent message"] [data-mention]')
            ?.getAttribute("aria-label"),
        ).toBe("harbor");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the list inside the visual viewport, which a keyboard or a zoom moves, and places it again when the viewport moves or the window resizes",
    () =>
      Effect.gen(function* () {
        const viewport = Object.assign(new dom.EventTarget(), {
          offsetTop: 300,
          offsetLeft: 20,
          width: 400,
          height: 200,
        });
        Reflect.set(dom, "visualViewport", viewport);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => void Reflect.deleteProperty(dom, "visualViewport")),
        );
        const { plugin } = wordsPopup("acme/words-ui", () => rows("kelp"));
        const { show } = yield* window(plugin);
        const { field } = yield* show(a);
        focus(field);
        typeInto(field, "@k");
        yield* settled(() => listbox() !== null);
        const box = () => {
          const { top, left, width } = (listbox() as unknown as HTMLElement).style;
          return [top, left, width];
        };
        expect(box()).toStrictEqual(["308px", "28px", "340px"]);
        viewport.offsetTop = 500;
        viewport.dispatchEvent(new dom.Event("scroll"));
        expect(box()[0]).toBe("508px");
        viewport.height = 100;
        viewport.width = 300;
        viewport.dispatchEvent(new dom.Event("resize"));
        expect(box()).toStrictEqual(["508px", "28px", "284px"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows a row without text as a line that is never picked, and Up, Down and Enter pass over it",
    () =>
      Effect.gen(function* () {
        const line = { id: "notes!", label: "Notes could not be searched.", group: "Notes" };
        const { plugin } = wordsPopup("acme/words-ui", ({ query }) => ({
          rows: query === "x" ? [line] : [line, choice("kelp", "Words"), choice("tide", "Words")],
        }));
        const { show, daemon } = yield* window(plugin);
        const { field, element } = yield* show(a);
        focus(field);
        typeInto(field, "@");
        yield* settled(() => options().length === 2);
        expect(listbox()?.textContent).toContain("Notes could not be searched.");
        expect(document.querySelector('[role="option"][aria-selected="true"]')?.textContent).toBe(
          "kelp",
        );
        pressKey(field, "ArrowUp");
        expect(document.querySelector('[role="option"][aria-selected="true"]')?.textContent).toBe(
          "tide",
        );
        pressKey(field, "ArrowDown");
        expect(document.querySelector('[role="option"][aria-selected="true"]')?.textContent).toBe(
          "kelp",
        );
        typeInto(field, "@x");
        yield* settled(() => listbox()?.textContent === line.label);
        pressEnter(field, {});
        yield* settled(() => daemon.sent.length === 1);
        expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["@x"]);
        expect(chips(element)).toHaveLength(0);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps an edit right after a pick apart from the pick in the undo history", () =>
    Effect.gen(function* () {
      const { plugin } = wordsPopup("acme/words-ui", () => rows("kelp"));
      const { show, drafts } = yield* window(plugin);
      const { field, element } = yield* show(a);
      focus(field);
      typeInto(field, "@k");
      yield* settled(() => options().length === 1);
      pressKey(field, "Enter");
      yield* chipsAre(element, 1);
      typeAfter(field, "more");
      yield* settled(() => fieldText(field) === "@kelp more");
      undone(field);
      yield* settled(() => fieldText(field) === "@kelp ");
      expect((yield* drafts.of(a)).text).toBe(`${marker("kelp")} `);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves Up, Down and Enter to the field when the list holds only lines of information, so Enter sends the text",
    () =>
      Effect.gen(function* () {
        const { plugin } = wordsPopup("acme/words-ui", () => ({
          rows: [{ id: "failure", label: "pico is not connected.", group: "Files" }],
        }));
        const { show, daemon } = yield* window(plugin);
        const { field } = yield* show(a);
        focus(field);
        typeInto(field, "@x");
        yield* settled(() => listbox()?.textContent?.includes("pico is not connected.") === true);
        pressKey(field, "ArrowDown");
        pressKey(field, "ArrowUp");
        pressEnter(field, {});
        yield* settled(() => daemon.sent.length > 0);
        expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["@x"]);
      }).pipe(Effect.scoped),
  );
});
