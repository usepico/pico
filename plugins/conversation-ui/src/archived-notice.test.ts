// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Layer from "effect/Layer";
import * as QueryPersistence from "effect/ui/QueryPersistence";
import * as TestClock from "effect/testing/TestClock";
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

  it.effect(
    "drops a failure line once the session is unarchived by another route, so that a later archive shows the notice without it",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        yield* double.archived([s1]);
        const { element } = yield* show(double, s1);
        yield* settled(() => noticeOf(element) !== null);
        yield* double.failArchive({ _tag: "Offline", reason: "lost the connection" });
        click(unarchive(element));
        yield* settled(() => noticeOf(element)?.querySelector("[role='alert']") != null);
        yield* double.archived([]);
        yield* settled(() => noticeOf(element) === null);
        expect(noticeOf(element)).toBeNull();
        yield* double.archived([s1]);
        yield* settled(() => noticeOf(element) !== null);
        expect(noticeOf(element)).not.toBeNull();
        expect(noticeOf(element)?.querySelector("[role='alert']")).toBeNull();
      }),
  );

  it.effect(
    "keeps following pico/loop/states after one answer failed, asking again at each new list of sessions, and shows nothing archived when pico/loop is off",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        yield* double.archived([s1]);
        const { element } = yield* show(double, s1);
        yield* settled(() => noticeOf(element) !== null);
        yield* double.failStates({ _tag: "Failed", message: "busy" });
        yield* settled(
          () => double.subscribed.filter((name) => name === "pico/transcript/sessions").length > 2,
        );
        expect(noticeOf(element)).not.toBeNull();
        yield* double.failStates(null);
        yield* double.archived([]);
        yield* double.connect;
        yield* settled(() => noticeOf(element) === null);
        expect(noticeOf(element)).toBeNull();
        yield* double.archived([s1]);
        yield* settled(() => noticeOf(element) !== null);
        expect(noticeOf(element)).not.toBeNull();
        yield* double.failStates({ _tag: "Failed", message: "no pico/loop", invalid: true });
        yield* settled(() => noticeOf(element) === null);
        expect(noticeOf(element)).toBeNull();
      }),
  );

  it.effect("moves the focus only from the notice of its own conversation", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      yield* double.archived([s1, s2]);
      const first = yield* show(double, s1);
      const second = yield* show(double, s2);
      yield* settled(() => noticeOf(first.element) !== null && noticeOf(second.element) !== null);
      expect(noticeOf(second.element)).not.toBeNull();
      yield* double.failArchive(null);
      (unarchive(second.element) as unknown as { focus: () => void }).focus();
      click(unarchive(first.element));
      yield* settled(() => noticeOf(first.element) === null);
      expect(noticeOf(first.element)).toBeNull();
      yield* idle;
      expect(dom.document.activeElement).toBe(unarchive(second.element));
    }),
  );

  it.effect(
    "shows no notice for an id the window saved until pico has confirmed it, so a session unarchived while the window was closed shows none",
    () =>
      Effect.gen(function* () {
        const saved = yield* Layer.build(KeyValueStore.layerMemory);
        const kept = Layer.provide(
          QueryPersistence.layerKvs({ prefix: "device", maxAge: "1 day" }),
          Layer.succeedContext(saved),
        );
        const before = yield* daemonDouble;
        yield* before.archived([s1]);
        const first = yield* show(before, s1, [], [], undefined, null, kept);
        yield* settled(() => noticeOf(first.element) !== null);
        yield* Effect.andThen(TestClock.adjust("5 seconds"), idle);

        const after = yield* daemonDouble;
        yield* after.states.close;
        const second = yield* show(after, s1, [], [], undefined, null, kept);
        yield* settled(() => messageField(second.element) !== null);
        yield* idle;
        expect(noticeOf(second.element)).toBeNull();
        const away = yield* daemonDouble;
        yield* away.states.close;
        yield* away.away(true);
        const third = yield* show(away, s1, [], [], undefined, null, kept);
        yield* settled(() => noticeOf(third.element) !== null);
        expect(noticeOf(third.element)).not.toBeNull();

        yield* after.states.open;
        yield* settled(() => false);
        expect(noticeOf(second.element)).toBeNull();
      }),
  );

  it.effect(
    "shows no notice for a saved id when the first answer of pico/loop/states fails, as pico has not confirmed it",
    () =>
      Effect.gen(function* () {
        const saved = yield* Layer.build(KeyValueStore.layerMemory);
        const kept = Layer.provide(
          QueryPersistence.layerKvs({ prefix: "device", maxAge: "1 day" }),
          Layer.succeedContext(saved),
        );
        const before = yield* daemonDouble;
        yield* before.archived([s1]);
        const first = yield* show(before, s1, [], [], undefined, null, kept);
        yield* settled(() => noticeOf(first.element) !== null);
        yield* Effect.andThen(TestClock.adjust("5 seconds"), idle);

        const after = yield* daemonDouble;
        yield* after.failStates({ _tag: "Failed", message: "busy" });
        const second = yield* show(after, s1, [], [], undefined, null, kept);
        yield* settled(() => messageField(second.element) !== null);
        yield* Effect.andThen(TestClock.adjust("1 second"), idle);
        expect(noticeOf(second.element)).toBeNull();
      }),
  );
});
