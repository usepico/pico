// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { SessionId as SessionIdOf } from "@usepico/transcript/api";
import type { HTMLElement, HTMLInputElement } from "happy-dom";
import {
  asking,
  buttonNamed,
  cardOf,
  daemonDouble,
  dom,
  messageField,
  messageText,
  noticed,
  open,
  other,
  session,
  pick,
  press,
  questionText,
  said,
  settled,
  show,
  submit,
  typeAnswer,
  typeMessage,
} from "../test/card.ts";

const three = [
  {
    question: "Which model reviews commands?",
    options: [{ label: "The cheap one", detail: "About 2 s each" }, { label: "The session's" }],
  },
  { question: "Show refused commands?", options: [{ label: "Yes" }, { label: "No" }] },
  { question: "What should happen on a timeout?" },
];
const one = [three[0] as (typeof three)[number]];

beforeEach(() => {
  dom.localStorage.clear();
});

describe("the card", () => {
  it.effect(
    "takes the message field's place for one question, with no pager and no review, and cannot be sent empty",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const element = yield* show(double);
        yield* settled(() => messageField(element) !== null);
        const ask = asking(one);
        yield* double.commit([ask]);
        yield* settled(() => cardOf(element) !== null && messageField(element) === null);
        expect(questionText(element)).toBe("Which model reviews commands?");
        for (const name of ["Previous question", "Next question", "Skip", "Next", "Review"])
          expect(buttonNamed(element, name)).toBeNull();
        expect(element.textContent).not.toContain(" of ");

        expect(buttonNamed(element, "Send")?.getAttribute("aria-disabled")).toBe("true");
        submit(element);
        press(element, "Send");
        yield* settled(() => false);
        expect(double.answered).toStrictEqual([]);

        pick(element, "The cheap one");
        yield* settled(() => buttonNamed(element, "Send")?.getAttribute("aria-disabled") === null);
        press(element, "Send");
        yield* settled(() => double.answered.length === 1);
        expect(double.answered).toStrictEqual([
          { session: expect.any(String), ask: ask.seq, answers: [{ pick: "The cheap one" }] },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "pages through three questions with answers kept: pick, skip, write, back to change a pick, review, tap one, send",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const element = yield* show(double);
        const ask = asking(three);
        yield* double.commit([ask]);
        yield* settled(() => cardOf(element) !== null);
        expect(element.textContent).toContain("1 of 3");

        pick(element, "The cheap one");
        yield* settled(() => buttonNamed(element, "Next") !== null);
        press(element, "Next");
        yield* settled(() => questionText(element) === "Show refused commands?");
        expect(element.textContent).toContain("2 of 3");
        press(element, "Skip");
        yield* settled(() => questionText(element) === "What should happen on a timeout?");
        typeAnswer(element, "refuse");
        yield* settled(() => buttonNamed(element, "Review") !== null);
        press(element, "Previous question");
        yield* settled(() => element.textContent?.includes("2 of 3") === true);
        press(element, "Previous question");
        yield* settled(() => questionText(element) === "Which model reviews commands?");
        pick(element, "The session's");
        yield* settled(() => false);
        press(element, "Next");
        yield* settled(() => questionText(element) === "Show refused commands?");
        press(element, "Next question");
        yield* settled(() => questionText(element) === "What should happen on a timeout?");
        press(element, "Review");
        yield* settled(() => questionText(element) === "Review your answers");
        const items = [...element.querySelectorAll("li button")].map((each) => each.textContent);
        expect(items).toStrictEqual([
          "1. Which model reviews commands?The session's",
          "2. Show refused commands?No answer",
          "3. What should happen on a timeout?refuse",
        ]);
        expect(element.textContent).toContain("1 not answered. You can still send.");
        press(element, "Send");
        yield* settled(() => double.answered.length === 1);
        expect(double.answered[0]?.answers).toStrictEqual([
          { pick: "The session's" },
          null,
          { text: "refuse" },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("goes back to a question with its answer kept when its review item is tapped", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const element = yield* show(double);
      yield* double.commit([asking(three)]);
      yield* settled(() => cardOf(element) !== null);
      pick(element, "The cheap one");
      yield* settled(() => false);
      press(element, "Next question");
      yield* settled(() => questionText(element) === "Show refused commands?");
      press(element, "Next question");
      yield* settled(() => questionText(element) === "What should happen on a timeout?");
      press(element, "Next question");
      yield* settled(() => questionText(element) === "Review your answers");
      press(element, "1. Which model reviews commands?The cheap one");
      yield* settled(() => questionText(element) === "Which model reviews commands?");
      const picked = element.querySelector(
        'input[value="The cheap one"]',
      ) as unknown as HTMLInputElement;
      expect(picked.checked).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "closes on the close button without sending, brings the message field back with its draft and one line that opens the card again with the answers kept, also in a window that opens later",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const element = yield* show(double);
        yield* settled(() => messageField(element) !== null);
        typeMessage(element, "half a sentence");
        yield* settled(() => messageText(element) === "half a sentence");
        yield* double.commit([asking(three)]);
        yield* settled(() => cardOf(element) !== null);
        pick(element, "The session's");
        yield* settled(() => false);

        press(element, "Close the questions");
        yield* settled(() => messageField(element) !== null);
        expect(messageText(element)).toBe("half a sentence");
        expect(cardOf(element)).toBeNull();
        expect(element.textContent).toContain("3 questions are waiting for you");
        expect(element.querySelector('[data-testid="ask/reopen"]')?.textContent).toContain(
          "3 questions are waiting for you",
        );
        expect(double.answered).toStrictEqual([]);

        const later = yield* show(double);
        yield* settled(
          () => later.textContent?.includes("3 questions are waiting for you") === true,
        );
        expect(cardOf(later)).toBeNull();
        expect(messageField(later)).not.toBeNull();
        press(later, "Open");
        yield* settled(() => cardOf(later) !== null);
        const picked = later.querySelector(
          'input[value="The session\'s"]',
        ) as unknown as HTMLInputElement;
        expect(picked.checked).toBe(true);
        expect(messageField(later)).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the unsent picks in a window that reloads halfway, and drops them once the ask is answered",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const first = yield* show(double);
        const ask = asking(three);
        yield* double.commit([ask]);
        yield* settled(() => cardOf(first) !== null);
        pick(first, "The cheap one");
        yield* settled(() => false);
        press(first, "Next");
        yield* settled(() => questionText(first) === "Show refused commands?");
        pick(first, "No");
        yield* settled(() => false);
        expect(dom.localStorage.length).toBe(1);

        const reloaded = yield* show(double);
        yield* settled(() => cardOf(reloaded) !== null);
        expect(reloaded.textContent).toContain("1 of 3");
        press(reloaded, "Next question");
        yield* settled(() => questionText(reloaded) === "Show refused commands?");
        const no = reloaded.querySelector('input[value="No"]') as unknown as HTMLInputElement;
        expect(no.checked).toBe(true);

        yield* double.commit([said("The cheap one")]);
        yield* settled(() => cardOf(reloaded) === null);
        expect(dom.localStorage.length).toBe(0);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "goes when the user sends a message instead and does not come back, while a notice leaves it open",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const element = yield* show(double);
        yield* double.commit([asking(one), noticed("[job] done")]);
        yield* settled(() => cardOf(element) !== null);
        yield* settled(() => false);
        expect(cardOf(element)).not.toBeNull();
        expect(messageField(element)).toBeNull();

        press(element, "Close the questions");
        yield* settled(() => messageField(element) !== null);
        yield* double.commit([said("never mind")]);
        yield* settled(() => element.textContent?.includes("waiting for you") === false);
        expect(cardOf(element)).toBeNull();
        expect(messageField(element)).not.toBeNull();
        const again = yield* show(double);
        yield* settled(() => messageField(again) !== null);
        yield* settled(() => false);
        expect(cardOf(again)).toBeNull();
        expect(again.textContent).not.toContain("waiting for you");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the newer ask in place of the open one, from its first question with no answers",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const element = yield* show(double);
        yield* double.commit([asking(three)]);
        yield* settled(() => cardOf(element) !== null);
        pick(element, "The cheap one");
        yield* settled(() => false);
        yield* double.commit([
          asking(
            three.map((each) => ({ ...each, question: `Again: ${each.question}` })),
            true,
          ),
        ]);
        yield* settled(() => questionText(element) === "Again: Which model reviews commands?");
        const yes = element.querySelector(
          'input[value="The cheap one"]',
        ) as unknown as HTMLInputElement;
        expect(yes.checked).toBe(false);
        expect(element.textContent).toContain("1 of 3");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows why the daemon refused an answer, keeps the card and the answers, and sends again on a retry",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const element = yield* show(double);
        yield* double.commit([asking(one)]);
        yield* settled(() => cardOf(element) !== null);
        yield* double.replyNext({
          _tag: "Refused",
          reason: "replaced",
          message: "Newer questions replaced these.",
        });
        yield* double.replyNext({ _tag: "Offline", reason: "pico/server stopped" });
        pick(element, "The cheap one");
        yield* settled(() => false);
        press(element, "Send");
        yield* settled(() => element.querySelector('[role="alert"]') !== null);
        expect(element.querySelector('[role="alert"]')?.textContent).toBe(
          "Newer questions replaced these.",
        );
        press(element, "Send");
        yield* settled(
          () =>
            element.querySelector('[role="alert"]')?.textContent ===
            "Not sent: pico/server stopped",
        );
        press(element, "Send");
        yield* settled(() => double.answered.length === 3);
        expect(double.answered.map(({ answers }) => answers)).toStrictEqual([
          [{ pick: "The cheap one" }],
          [{ pick: "The cheap one" }],
          [{ pick: "The cheap one" }],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "moves the focus to the question when it takes the place of a message field that had it, takes none otherwise, and gives it to the field when the user closes the card",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const element = yield* show(double);
        yield* settled(() => messageField(element) !== null);
        (messageField(element) as unknown as HTMLElement).focus();
        yield* double.commit([asking(one)]);
        yield* settled(() => cardOf(element) !== null);
        yield* settled(() => dom.document.activeElement?.tagName === "H2");
        expect(dom.document.activeElement?.textContent).toBe("Which model reviews commands?");

        press(element, "Close the questions");
        yield* settled(() => dom.document.activeElement === messageField(element));
        expect(dom.document.activeElement).toBe(messageField(element));

        const elsewhere = dom.document.createElement("input");
        dom.document.body.append(elsewhere);
        elsewhere.focus();
        const other = yield* show(double);
        yield* settled(() => other.textContent?.includes("waiting for you") === true);
        elsewhere.focus();
        yield* double.commit([asking([{ question: "Third?" }])]);
        yield* settled(() => questionText(other) === "Third?");
        yield* settled(() => false);
        expect(dom.document.activeElement).toBe(elsewhere);
        elsewhere.remove();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks for the focus in the one place to answer: the own answer field of a question, the heading of the review, and nothing on a page that is not shown",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const element = yield* show(double);
        yield* double.commit([asking(three)]);
        yield* settled(() => cardOf(element) !== null);
        const asked = () =>
          [...element.querySelectorAll("[data-autofocus]")].map(
            (each) => `${each.tagName} ${each.getAttribute("aria-label") ?? each.textContent}`,
          );
        expect(asked()).toStrictEqual(["INPUT Your own answer"]);
        press(element, "Next question");
        yield* settled(() => questionText(element) === "Show refused commands?");
        press(element, "Next question");
        yield* settled(() => questionText(element) === "What should happen on a timeout?");
        press(element, "Next question");
        yield* settled(() => questionText(element) === "Review your answers");
        expect(asked()).toStrictEqual(["H2 Review your answers"]);
        press(element, "Previous question");
        yield* settled(() => questionText(element) === "What should happen on a timeout?");
        expect(asked()).toStrictEqual(["INPUT Your own answer"]);
      }).pipe(Effect.scoped),
  );

  it.effect("names every button and input and moves the focus to the new page", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const element = yield* show(double);
      yield* double.commit([asking(three)]);
      yield* settled(() => cardOf(element) !== null);
      const nameless = [
        ...(cardOf(element)?.querySelectorAll("button, input, [role='radio']") ?? []),
      ]
        .filter(
          (each) =>
            (each.getAttribute("aria-label") ?? "") === "" &&
            (each.textContent ?? "") === "" &&
            each.closest("label") === null,
        )
        .map((each) => each.outerHTML);
      expect(nameless).toStrictEqual([]);
      press(element, "Skip");
      yield* settled(() => questionText(element) === "Show refused commands?");
      yield* settled(() => dom.document.activeElement?.tagName === "H2");
      expect(dom.document.activeElement?.textContent).toBe("Show refused commands?");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "gives the message field back when its panel is listed again after the ask was answered meanwhile",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { element, unlist, list } = yield* open(double);
        yield* double.commit([asking(one)]);
        yield* settled(() => cardOf(element) !== null && messageField(element) === null);
        yield* unlist;
        yield* settled(() => cardOf(element) === null);
        yield* double.commit([said("answered elsewhere")]);
        yield* list;
        yield* settled(() => messageField(element) !== null);
        expect(cardOf(element)).toBeNull();
        expect(messageField(element)).not.toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect("takes the place again when its panel is listed again while the ask is open", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { element, unlist, list } = yield* open(double);
      yield* double.commit([asking(one)]);
      yield* settled(() => cardOf(element) !== null && messageField(element) === null);
      yield* unlist;
      yield* settled(() => cardOf(element) === null && messageField(element) !== null);
      yield* list;
      yield* settled(() => cardOf(element) !== null && messageField(element) === null);
      expect(questionText(element)).toBe("Which model reviews commands?");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the answers in the card and logs a warning when the device refuses to store them",
    () =>
      Effect.gen(function* () {
        const store = dom.localStorage;
        const original = store.setItem.bind(store);
        Object.defineProperty(store, "setItem", {
          configurable: true,
          value: () => {
            throw new Error("quota");
          },
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() =>
            Object.defineProperty(store, "setItem", { configurable: true, value: original }),
          ),
        );
        const double = yield* daemonDouble;
        const warnings: Array<string> = [];
        const { element } = yield* open(double, undefined, warnings);
        yield* double.commit([asking(one)]);
        yield* settled(() => cardOf(element) !== null);
        pick(element, "The cheap one");
        yield* settled(() => warnings.length > 0);
        expect(warnings).toStrictEqual([expect.stringContaining("refused to keep the answers")]);
        press(element, "Send");
        yield* settled(() => double.answered.length === 1);
        expect(double.answered[0]?.answers).toStrictEqual([{ pick: "The cheap one" }]);
      }).pipe(Effect.scoped),
  );

  it.effect("gives the message field back when the entries of its session cannot be read", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { element } = yield* open(double);
      yield* double.commit([asking(one)]);
      yield* settled(() => cardOf(element) !== null && messageField(element) === null);
      yield* double.breakEntries(session);
      yield* double.commit([noticed("[job] done")]);
      yield* settled(() => cardOf(element) === null && messageField(element) !== null);
      expect(cardOf(element)).toBeNull();
      expect(messageField(element)).not.toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect(
    "shows each session its own ask and message field when the composer moves to another session",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { element, switchTo } = yield* open(double);
        yield* double.commit([asking(one), asking([three[1] as never], false, other)]);
        yield* settled(() => cardOf(element) !== null);
        expect(questionText(element)).toBe("Which model reviews commands?");

        switchTo(other);
        yield* settled(
          () =>
            questionText(element) === "Show refused commands?" && messageField(element) === null,
        );
        expect(messageField(element)).toBeNull();

        switchTo(SessionIdOf.make("01KDVDNA006WS0A7AS7VS1T4T3"));
        yield* settled(() => cardOf(element) === null && messageField(element) !== null);
        expect(cardOf(element)).toBeNull();

        switchTo(other);
        yield* settled(() => cardOf(element) !== null && messageField(element) === null);
        switchTo(SessionIdOf.make("01KDVDNA006WS0A7AS7VS1T4T1"));
        yield* settled(
          () =>
            questionText(element) === "Which model reviews commands?" &&
            messageField(element) === null,
        );
        expect(messageField(element)).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "moves the focus to the new question when a newer ask replaces the one the user writes in",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const element = yield* show(double);
        yield* double.commit([asking(one)]);
        yield* settled(() => cardOf(element) !== null);
        const field = element.querySelector('input[aria-label="Your own answer"]');
        (field as unknown as HTMLElement).focus();
        yield* double.commit([asking([three[1] as never], true)]);
        yield* settled(() => questionText(element) === "Show refused commands?");
        yield* settled(() => dom.document.activeElement?.tagName === "H2");
        expect(dom.document.activeElement?.textContent).toBe("Show refused commands?");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the focus alone when a newer ask replaces the open one and it was elsewhere",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const element = yield* show(double);
        yield* double.commit([asking(one)]);
        yield* settled(() => cardOf(element) !== null);
        const elsewhere = dom.document.createElement("button");
        dom.document.body.append(elsewhere);
        elsewhere.focus();
        yield* double.commit([asking([three[1] as never], true)]);
        yield* settled(() => questionText(element) === "Show refused commands?");
        yield* settled(() => false);
        expect(dom.document.activeElement).toBe(elsewhere);
        elsewhere.remove();
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the picks of an ask the window has not loaded yet", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const element = yield* show(double);
      const stored = '{"answers":[{"pick":"Yes"}],"closed":false}';
      const base = "pico/ask/01KDVDNA006WS0A7AS7VS1T4T1/";
      const older = asking(one);
      const newest = asking(one);
      dom.localStorage.setItem(`${base}999999`, stored);
      dom.localStorage.setItem(`${base}${older.seq}`, stored);
      yield* double.commit([older, newest]);
      yield* settled(() => cardOf(element) !== null);
      expect(dom.localStorage.getItem(`${base}999999`)).toBe(stored);
      expect(dom.localStorage.getItem(`${base}${older.seq}`)).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect(
    "lays every page of the card in one place, with the pages not shown out of reach of the keyboard and screen readers",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const element = yield* show(double);
        yield* double.commit([asking(three)]);
        yield* settled(() => cardOf(element) !== null);
        const pages = [...(cardOf(element)?.querySelectorAll("[data-page]") ?? [])];
        expect(pages).toHaveLength(4);
        const state = () => pages.map((page) => page.hasAttribute("inert"));
        expect(state()).toStrictEqual([false, true, true, true]);
        expect(pages[1]?.getAttribute("aria-hidden")).toBe("true");
        expect(pages[0]?.getAttribute("aria-hidden")).toBeNull();
        press(element, "Skip");
        yield* settled(() => questionText(element) === "Show refused commands?");
        expect(state()).toStrictEqual([true, false, true, true]);
        const names = [...(cardOf(element)?.querySelectorAll('input[type="radio"]') ?? [])].map(
          (radio) => radio.getAttribute("name"),
        );
        expect(new Set(names).size).toBe(2);
      }).pipe(Effect.scoped),
  );
});
