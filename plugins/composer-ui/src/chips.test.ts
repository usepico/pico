// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { fieldText, pressKey, settled, typeAfter } from "@usepico/composer-ui/testing";
import type { Element as DomElement } from "happy-dom";
import { paste } from "../test/composer.ts";
import { a, chips, dom, focus, marker, undone, window, chipsAre } from "../test/popup.ts";

describe("a chip in the field of a message", () => {
  const harbor = marker("harbor");

  const withDraft = (text: string) =>
    Effect.gen(function* () {
      const opened = yield* window();
      yield* opened.drafts.update(a, (draft) => ({ ...draft, text }));
      const shown = yield* opened.show(a);
      focus(shown.field);
      return { ...opened, ...shown };
    });

  // Puts the caret in the text before the first chip of the first line, `offset` characters in, as the browser
  // does, and lets the editor read it.
  const caretAt = (field: DomElement, offset: number) => {
    const text = field.querySelector("p")?.firstChild;
    if (text == null) throw new Error("no text");
    dom.getSelection().collapse(text, offset);
    document.dispatchEvent(new dom.Event("selectionchange") as never);
  };

  it.effect("draws one chip, named by its label, for each marker the draft holds", () =>
    Effect.gen(function* () {
      const { element, field } = yield* withDraft(`a ${harbor}${marker("kelp")} b`);
      expect(
        chips(element).map((chip) => [chip.getAttribute("role"), chip.getAttribute("aria-label")]),
      ).toStrictEqual([
        ["img", "harbor"],
        ["img", "kelp"],
      ]);
      expect(fieldText(field)).toBe("a @harbor@kelp b");
    }).pipe(Effect.scoped),
  );

  it.effect("shows a long name cut to 32 characters, and names the chip by the whole name", () =>
    Effect.gen(function* () {
      const long = "k".repeat(40);
      const { element } = yield* withDraft(`${marker(long)} ${marker("short")}`);
      expect(
        chips(element).map((chip) => [chip.textContent, chip.getAttribute("aria-label")]),
      ).toStrictEqual([
        [`@${"k".repeat(31)}\u2026`, long],
        ["@short", "short"],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "removes the whole chip with Backspace, Option+Backspace and Ctrl+Backspace beside it, and undo brings it back",
    () =>
      Effect.gen(function* () {
        for (const details of [{}, { altKey: true }, { ctrlKey: true }]) {
          const { element, field, drafts } = yield* withDraft(`x ${harbor}`);
          expect(pressKey(field, "Backspace", details)).toBe(true);
          yield* chipsAre(element, 0);
          expect((yield* drafts.of(a)).text).toBe("x ");
          undone(field);
          yield* chipsAre(element, 1);
          expect((yield* drafts.of(a)).text).toBe(`x ${harbor}`);
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "removes the whole chip with Delete before it, and the line up to it with Cmd+Backspace on a Mac only",
    () =>
      Effect.gen(function* () {
        const forward = yield* withDraft(`a${harbor}x`);
        caretAt(forward.field, 1);
        expect(pressKey(forward.field, "Delete")).toBe(true);
        yield* chipsAre(forward.element, 0);
        expect((yield* forward.drafts.of(a)).text).toBe("ax");
        const platform = Object.getOwnPropertyDescriptor(navigator, "platform");
        try {
          for (const [system, taken] of [
            ["MacIntel", true],
            ["Linux x86_64", false],
          ] as const) {
            Object.defineProperty(navigator, "platform", { value: system, configurable: true });
            const line = yield* withDraft(`abc ${harbor}`);
            expect(pressKey(line.field, "Backspace", { metaKey: true }), system).toBe(taken);
            if (taken) {
              yield* chipsAre(line.element, 0);
              expect((yield* line.drafts.of(a)).text).toBe("");
            } else expect(chips(line.element)).toHaveLength(1);
          }
        } finally {
          if (platform === undefined) Reflect.deleteProperty(navigator, "platform");
          else Object.defineProperty(navigator, "platform", platform);
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "makes the deletion of a chip an undo step of its own, so that undo brings the chip back right after a paste, with a key, the on-screen keyboard, a selection that holds it, and a cut",
    () =>
      Effect.gen(function* () {
        const deleteWith = {
          backspace: (field: DomElement) => pressKey(field, "Backspace"),
          beforeinput: (field: DomElement) =>
            field.dispatchEvent(
              new dom.InputEvent("beforeinput", {
                inputType: "deleteContentBackward",
                bubbles: true,
                cancelable: true,
              }),
            ),
          selection: (field: DomElement) => {
            focus(field);
            const range = document.createRange();
            range.selectNodeContents(field.querySelector("p") as never);
            dom.getSelection().removeAllRanges();
            dom.getSelection().addRange(range as never);
            document.dispatchEvent(new dom.Event("selectionchange") as never);
            pressKey(field, "Backspace");
          },
          cut: (field: DomElement) => {
            focus(field);
            const range = document.createRange();
            range.selectNodeContents(field.querySelector("p") as never);
            dom.getSelection().removeAllRanges();
            dom.getSelection().addRange(range as never);
            document.dispatchEvent(new dom.Event("selectionchange") as never);
            // A key makes the editor read the selection at once; left alone it does after 20 ms of real time.
            pressKey(field, "Shift");
            const event = new dom.Event("cut", { bubbles: true, cancelable: true });
            Object.assign(event, { clipboardData: { setData: () => {}, clearData: () => {} } });
            field.dispatchEvent(event);
          },
        };
        for (const [name, remove] of Object.entries(deleteWith)) {
          const { element, field } = yield* withDraft("");
          paste(element, [], harbor);
          expect(chips(element), name).toHaveLength(1);
          remove(field);
          yield* chipsAre(element, 0);
          undone(field);
          yield* chipsAre(element, 1);
          expect(fieldText(field), name).toBe("@harbor");
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the deletion of a chip an undo step of its own when typing follows it at once, so that one undo takes back the typing only",
    () =>
      Effect.gen(function* () {
        const { element, field } = yield* withDraft("");
        paste(element, [], harbor);
        pressKey(field, "Backspace");
        yield* chipsAre(element, 0);
        typeAfter(field, "x");
        yield* settled(() => fieldText(field) === "x");
        undone(field);
        yield* settled(() => fieldText(field) === "");
        expect(chips(element)).toHaveLength(0);
        undone(field);
        yield* chipsAre(element, 1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "removes the whole chip when the on-screen keyboard deletes with beforeinput and no useful keydown",
    () =>
      Effect.gen(function* () {
        const { element, field, drafts } = yield* withDraft(`x ${harbor}`);
        const event = new dom.InputEvent("beforeinput", {
          inputType: "deleteContentBackward",
          bubbles: true,
          cancelable: true,
        });
        field.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
        yield* chipsAre(element, 0);
        expect((yield* drafts.of(a)).text).toBe("x ");
      }).pipe(Effect.scoped),
  );

  it.effect("leaves a deletion that is not beside a chip to the browser", () =>
    Effect.gen(function* () {
      const { field } = yield* withDraft(`x ${harbor}`);
      caretAt(field, 1);
      const event = new dom.InputEvent("beforeinput", {
        inputType: "deleteContentBackward",
        bubbles: true,
        cancelable: true,
      });
      field.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }).pipe(Effect.scoped),
  );
});
