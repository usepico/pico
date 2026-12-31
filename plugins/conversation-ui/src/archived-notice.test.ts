// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { messageField, settled } from "@usepico/composer-ui/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import { SessionId } from "@usepico/transcript/api";
import type { Element as DomElement, Window } from "happy-dom";
import { daemonDouble, idle, show } from "../test/conversation.ts";

const dom = globalThis as unknown as Window;
const s2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T2");

const noticeOf = (element: DomElement) =>
  element.querySelector("section[aria-label='Archived session']");
const unarchive = (element: DomElement) =>
  [...element.querySelectorAll("button")].find((button) => button.textContent === "Unarchive") ??
  null;
const click = (button: DomElement | null) => {
  if (button === null) throw new Error("no Unarchive button");
  (button as unknown as { click: () => void }).click();
};

describe("the notice of an archived session", () => {
  it.effect(
    "shows above the message field, with an Unarchive button, only while pico/loop/states says the session is archived",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { element } = yield* show(double, s1);
        yield* settled(() => messageField(element) !== null);
        yield* idle;
        expect(noticeOf(element)).toBeNull();
        yield* double.archived([s2]);
        yield* idle;
        expect(noticeOf(element)).toBeNull();
        yield* double.archived([s1, s2]);
        yield* settled(() => noticeOf(element) !== null);
        expect(noticeOf(element)?.textContent).toBe(
          "Archived. Sending a message unarchives it.Unarchive",
        );
        const field = messageField(element);
        expect(
          (noticeOf(element)?.compareDocumentPosition(field as never) ?? 0) &
            dom.Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        expect(field?.getAttribute("contenteditable")).not.toBe("false");
        yield* double.archived([s2]);
        yield* settled(() => noticeOf(element) === null);
      }),
  );

  it.effect("shows no notice for a session while pico has not told which are archived", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      yield* double.states.close;
      const { element } = yield* show(double, s1);
      yield* settled(() => messageField(element) !== null);
      yield* idle;
      expect(noticeOf(element)).toBeNull();
      expect(double.archives).toStrictEqual([]);
    }),
  );

  it.effect(
    "unarchives with pico/loop/archive when Unarchive is pressed, sends nothing, and moves the focus from the button to the message field",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        yield* double.archived([s1]);
        const { element } = yield* show(double, s1);
        yield* settled(() => noticeOf(element) !== null);
        const button = unarchive(element);
        (button as unknown as { focus: () => void }).focus();
        click(button);
        yield* settled(() => noticeOf(element) === null);
        expect(double.archives).toStrictEqual([{ session: s1, archived: false }]);
        expect(double.sent).toStrictEqual([]);
        yield* settled(() => dom.document.activeElement === messageField(element));
        expect(dom.document.activeElement).toBe(messageField(element));
      }),
  );

  it.effect("leaves the focus where it is when the notice goes while the focus is elsewhere", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      yield* double.archived([s1]);
      const { element } = yield* show(double, s1);
      yield* settled(() => noticeOf(element) !== null);
      const elsewhere = dom.document.createElement("input");
      dom.document.body.append(elsewhere);
      yield* Effect.addFinalizer(() => Effect.sync(() => elsewhere.remove()));
      elsewhere.focus();
      click(unarchive(element));
      yield* settled(() => noticeOf(element) === null);
      yield* idle;
      expect(dom.document.activeElement).toBe(elsewhere);
    }),
  );

  it.effect(
    "keeps the notice and its button and says why in one line when pico fails the call, and unarchives on a second press",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        yield* double.archived([s1]);
        const { element } = yield* show(double, s1);
        yield* settled(() => noticeOf(element) !== null);
        yield* double.failArchive({ _tag: "Offline", reason: "lost the connection" });
        click(unarchive(element));
        yield* settled(() => noticeOf(element)?.querySelector("[role='alert']") != null);
        expect(noticeOf(element)?.querySelector("[role='alert']")?.textContent).toBe(
          "Could not unarchive: pico is not connected.",
        );
        expect(unarchive(element)).not.toBeNull();
        yield* double.failArchive({ _tag: "Failed", message: "no such session" });
        click(unarchive(element));
        yield* settled(
          () =>
            noticeOf(element)?.querySelector("[role='alert']")?.textContent !==
            "Could not unarchive: pico is not connected.",
        );
        expect(noticeOf(element)?.querySelector("[role='alert']")?.textContent).toBe(
          "Could not unarchive: no such session",
        );
        yield* double.failArchive({ _tag: "Failed", message: "late", mayHaveRun: true });
        click(unarchive(element));
        yield* settled(
          () =>
            noticeOf(element)?.querySelector("[role='alert']")?.textContent !==
            "Could not unarchive: no such session",
        );
        expect(noticeOf(element)?.querySelector("[role='alert']")?.textContent).toBe(
          "pico did not answer, so the session may have been unarchived.",
        );
        yield* double.failArchive(null);
        click(unarchive(element));
        yield* settled(() => noticeOf(element) === null);
      }),
  );
});
