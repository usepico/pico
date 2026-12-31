// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  click,
  messageField,
  fieldText,
  pressEnter,
  sessionId,
  settled,
  typeInto,
} from "@usepico/composer-ui/testing";
import { writeMention } from "@usepico/mentions/api";
import { Links, UiPlugin } from "@usepico/ui/client";
import { daemonDouble, show } from "../test/composer.ts";

const s1 = sessionId(1);

describe("the conversation", () => {
  it.effect("draws a plus to attach images and an arrow in Send, whose name stays Send", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s1);
      yield* settled(() => messageField(element) !== null);
      const icons = [...element.querySelectorAll("svg")];
      expect(icons.map((icon) => icon.closest("button, label")?.tagName)).toStrictEqual([
        "LABEL",
        "BUTTON",
      ]);
      expect(icons.map((icon) => icon.getAttribute("aria-hidden"))).toStrictEqual(["true", "true"]);
      expect(element.querySelector('button[type="submit"]')?.textContent).toBe("Send");
    }).pipe(Effect.scoped),
  );

  it.effect("asks for the focus in the message field of a session that already exists", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s1);
      yield* settled(() => messageField(element) !== null);
      expect(messageField(element)?.hasAttribute("data-autofocus")).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "sends the message on Enter or Send and clears the field, keeps Shift+Enter and Enter during a composition as typing, and sends no blank message",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element } = yield* show(daemon, s1);
        yield* settled(() => messageField(element) !== null);
        const field = messageField(element);
        if (field === null) throw new Error("no message field");

        typeInto(field, "hello");
        yield* settled(() => fieldText(field) === "hello");
        expect(pressEnter(field, { shiftKey: true })).toBe(true);
        yield* settled(() => fieldText(field) === "hello\n");
        typeInto(field, "hello");
        yield* settled(() => fieldText(field) === "hello");
        expect(pressEnter(field, { isComposing: true })).toBe(false);
        expect(pressEnter(field, { keyCode: 229 })).toBe(false);
        yield* settled(() => daemon.sent.length > 0);
        expect(daemon.sent).toStrictEqual([]);

        expect(pressEnter(field, {})).toBe(true);
        yield* settled(() => daemon.sent.length === 1);
        expect(daemon.sent).toStrictEqual([
          {
            session: s1,
            id: expect.stringMatching(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u),
            text: "hello",
          },
        ]);
        yield* settled(() => fieldText(field) === "");
        expect(fieldText(field)).toBe("");

        typeInto(field, "   ");
        pressEnter(field, {});
        typeInto(field, "second");
        yield* settled(() => fieldText(field) === "second");
        click(element, 'button[type="submit"]');
        yield* settled(() => daemon.sent.length === 2);
        expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["hello", "second"]);
        expect(new Set(daemon.sent.map(({ id }) => id)).size).toBe(2);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends nothing and adds no line for an Enter that stays down, keeps a held Shift+Enter and a held Enter of a composition as typing, and sends on the next press",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { field } = yield* show(daemon, s1);
        typeInto(field, "hello");
        yield* settled(() => fieldText(field) === "hello");
        const repeat = true;
        expect(pressEnter(field, { repeat })).toBe(true);
        expect(pressEnter(field, { repeat, shiftKey: true })).toBe(true);
        yield* settled(() => fieldText(field) === "hello\n");
        typeInto(field, "hello");
        yield* settled(() => fieldText(field) === "hello");
        expect(pressEnter(field, { repeat, isComposing: true })).toBe(false);
        expect(pressEnter(field, { repeat })).toBe(true);
        yield* settled(() => daemon.sent.length > 0);
        expect(daemon.sent).toStrictEqual([]);
        expect(fieldText(field)).toBe("hello");

        pressEnter(field, {});
        yield* settled(() => daemon.sent.length === 1 && fieldText(field) === "");
        expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["hello"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends the message to its session with a ULID when the user clicks Send, and clears the field",
    () =>
      Effect.gen(function* () {
        const session = sessionId(2);
        const daemon = yield* daemonDouble;
        const { element } = yield* show(daemon, session);
        yield* settled(() => messageField(element) !== null);
        const field = messageField(element);
        if (field === null) throw new Error("no message field");
        typeInto(field, "by button");
        yield* settled(() => fieldText(field) === "by button");
        click(element, 'button[type="submit"]');
        yield* settled(() => daemon.sent.length > 0 && fieldText(field) === "");
        expect(daemon.sent).toStrictEqual([
          {
            session,
            id: expect.stringMatching(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u),
            text: "by button",
          },
        ]);
        expect(fieldText(field)).toBe("");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps each message it could not send apart from the field with the reason, and Retry sends it again with the same id while Discard drops it",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.answerNext({ _tag: "NoSession" });
        yield* daemon.answerNext({ _tag: "Offline", reason: "pico/server stopped" });
        const { element } = yield* show(daemon, s1);
        yield* settled(() => messageField(element) !== null);
        const field = messageField(element);
        if (field === null) throw new Error("no message field");
        const unsent = () =>
          [...element.querySelectorAll('[aria-label="Unsent message"]')].map((each) =>
            [...each.querySelectorAll("p")].map((part) => part.textContent),
          );

        typeInto(field, "first draft");
        pressEnter(field, {});
        typeInto(field, "second draft");
        yield* settled(() => unsent().length === 1);
        expect(unsent()).toStrictEqual([[`Sending failed: no session ${s1}`, "first draft"]]);
        expect(fieldText(field)).toBe("second draft");

        pressEnter(field, {});
        yield* settled(() => unsent().length === 2);
        expect(unsent()).toStrictEqual([
          [`Sending failed: no session ${s1}`, "first draft"],
          ["Sending failed: pico/server stopped", "second draft"],
        ]);
        expect(fieldText(field)).toBe("");

        click(element, '[aria-label="Unsent message"] button');
        yield* settled(() => daemon.sent.length === 3);
        expect(daemon.sent[2]).toStrictEqual(daemon.sent[0]);
        yield* settled(() => unsent().length === 1);
        expect(unsent()).toStrictEqual([["Sending failed: pico/server stopped", "second draft"]]);

        click(element, '[aria-label="Unsent message"] button:last-of-type');
        yield* settled(() => unsent().length === 0);
        expect(unsent()).toStrictEqual([]);
        expect(daemon.sent).toHaveLength(3);
      }).pipe(Effect.scoped),
  );

  it.effect("moves the focus to the message field after Retry and after Discard", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.answerNext({ _tag: "Offline", reason: "pico/server stopped" });
      yield* daemon.answerNext({ _tag: "Offline", reason: "pico/server stopped" });
      const { element } = yield* show(daemon, s1);
      yield* settled(() => messageField(element) !== null);
      const field = messageField(element);
      if (field === null) throw new Error("no message field");
      const unsent = () => element.querySelectorAll('[aria-label="Unsent message"]').length;
      for (const text of ["one", "two"]) {
        typeInto(field, text);
        pressEnter(field, {});
        yield* settled(() => fieldText(field) === "");
      }
      yield* settled(() => unsent() === 2);
      expect(element.ownerDocument.activeElement).not.toBe(field);

      const retry = element.querySelector('[aria-label="Unsent message"] button');
      (retry as HTMLElement | null)?.focus();
      click(element, '[aria-label="Unsent message"] button');
      yield* settled(() => element.ownerDocument.activeElement === field);
      expect(element.ownerDocument.activeElement).toBe(field);
      expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["one", "two", "one"]);

      const discard = element.querySelector('[aria-label="Unsent message"] button:last-of-type');
      (discard as HTMLElement | null)?.focus();
      click(element, '[aria-label="Unsent message"] button:last-of-type');
      yield* settled(() => unsent() === 0);
      yield* settled(() => element.ownerDocument.activeElement === field);
      expect(element.ownerDocument.activeElement).toBe(field);
      expect(daemon.sent).toHaveLength(3);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "draws the mentions of an unsent message as chips that open what a plugin claims, and leaves the others inert",
    () =>
      Effect.gen(function* () {
        const harbor = writeMention({ label: "harbor", type: "acme/words/word", id: "harbor" });
        const other = writeMention({ label: "other", type: "acme/words/other", id: "x" });
        const wordsUi = UiPlugin.define(UiPlugin.api("acme/words-ui", {}), {
          hooks: [
            Links.on("final", (link) =>
              link.target === null && link.href.startsWith("mention:acme/words/word?")
                ? { ...link, target: { feature: "acme/words-ui/page", props: {} } }
                : link,
            ),
          ],
        });
        const daemon = yield* daemonDouble;
        yield* daemon.answerNext({ _tag: "NoSession" });
        const { element, opened } = yield* show(daemon, s1, undefined, [wordsUi]);
        const field = messageField(element);
        if (field === null) throw new Error("no message field");
        typeInto(field, `see ${harbor} and ${other}`);
        pressEnter(field, {});
        const chips = () => [
          ...element.querySelectorAll('[aria-label="Unsent message"] [data-mention]'),
        ];
        yield* settled(() => chips().length === 2);
        yield* settled(() => chips()[0]?.getAttribute("role") === "link");
        expect(
          chips().map((chip) => [chip.getAttribute("role"), chip.getAttribute("tabindex")]),
        ).toStrictEqual([
          ["link", "0"],
          ["img", null],
        ]);
        click(element, '[aria-label="Unsent message"] [data-mention]');
        yield* settled(() => opened.length > 0);
        expect(opened).toStrictEqual([
          { feature: "acme/words-ui/page", props: {}, where: "reveal" },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "draws every unsent message that starts with a mention, with its chip, and keeps the field",
    () =>
      Effect.gen(function* () {
        const first = writeMention({ label: "harbor", type: "acme/words/word", id: "harbor" });
        const second = writeMention({ label: "tide", type: "acme/words/word", id: "tide" });
        const daemon = yield* daemonDouble;
        yield* daemon.answerNext({ _tag: "NoSession" });
        yield* daemon.answerNext({ _tag: "NoSession" });
        const { element } = yield* show(daemon, s1);
        yield* settled(() => messageField(element) !== null);
        const field = messageField(element);
        if (field === null) throw new Error("no message field");
        typeInto(field, `${first} one`);
        pressEnter(field, {});
        yield* settled(
          () => element.querySelectorAll('[aria-label="Unsent message"]').length === 1,
        );
        typeInto(field, `${second} two`);
        pressEnter(field, {});
        yield* settled(
          () => element.querySelectorAll('[aria-label="Unsent message"]').length === 2,
        );
        expect(
          [...element.querySelectorAll('[aria-label="Unsent message"]')].map((each) => [
            each.querySelector("[data-mention]")?.getAttribute("aria-label") ?? null,
            each.querySelector("p:nth-of-type(2)")?.textContent ?? null,
          ]),
        ).toStrictEqual([
          ["harbor", "@harbor one"],
          ["tide", "@tide two"],
        ]);
        expect(messageField(element)).not.toBeNull();
      }).pipe(Effect.scoped),
  );
});
