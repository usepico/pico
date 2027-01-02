// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  fieldText,
  messageField,
  sessionId,
  settled,
  typeInto,
} from "@usepico/composer-ui/testing";
import { daemonDouble, openWindow, show } from "../test/composer.ts";
import type { Element as DomElement, Window } from "happy-dom";

const s1 = sessionId(1);
const s2 = sessionId(2);
const dom = globalThis as unknown as Window;

const sendButton = (element: DomElement) => {
  const button = element.querySelector("form button[data-stop], form button[type=submit]");
  if (button === null) throw new Error("no send button");
  return button;
};
const nameOf = (element: DomElement) => sendButton(element).textContent;
const alerts = (element: DomElement) =>
  [...element.querySelectorAll('[role="alert"]')].map(({ textContent }) => textContent);

const until = (check: () => boolean) =>
  Effect.andThen(settled(check), () =>
    check() ? Effect.void : Effect.die(new Error("the page did not come to the state in time")),
  );

const press = (button: DomElement, detail: number) =>
  button.dispatchEvent(new dom.MouseEvent("click", { bubbles: true, cancelable: true, detail }));

const mark = (daemon: Effect.Success<typeof daemonDouble>, kind: "run-start" | "run-end") =>
  daemon.record({ session: s1, id: kind, text: "" }, kind);

describe("the Stop button", () => {
  it.effect(
    "keeps Send while the run is paused, with an empty field too, sends nothing when it is pressed empty, and turns to Stop once the pause ends",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element } = yield* show(daemon, s1);
        yield* daemon.pause(s1, true);
        yield* mark(daemon, "run-start");
        yield* settled(() => false).pipe(Effect.ignore);
        expect(nameOf(element)).toBe("Send");
        press(sendButton(element), 1);
        yield* settled(() => false).pipe(Effect.ignore);
        expect(daemon.sent).toStrictEqual([]);
        expect(daemon.interrupted).toStrictEqual([]);
        yield* daemon.pause(s1, false);
        yield* until(() => nameOf(element) === "Stop");
      }),
  );

  it.effect(
    "replaces Send while a run is open and the field is empty, and turns back to Send with text or an image, or once the run ended",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element, field } = yield* show(daemon, s1);
        expect(nameOf(element)).toBe("Send");
        const shown = () => sendButton(element).querySelector("use")?.getAttribute("href");
        expect(shown()).toBe("#pico-icon-arrow-up");

        yield* mark(daemon, "run-start");
        yield* until(() => nameOf(element) === "Stop");
        expect(sendButton(element).getAttribute("type")).toBe("button");
        expect(shown()).toBe("#pico-icon-stop");

        typeInto(field, "more");
        yield* until(() => nameOf(element) === "Send");
        expect(sendButton(element).getAttribute("type")).toBe("submit");
        typeInto(field, "  ");
        yield* until(() => nameOf(element) === "Stop");

        yield* mark(daemon, "run-end");
        yield* until(() => nameOf(element) === "Send");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "interrupts the session once on a click, says Stopping until the run-end arrives, and then Send again",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element } = yield* show(daemon, s1);
        yield* mark(daemon, "run-start");
        yield* until(() => nameOf(element) === "Stop");

        const button = sendButton(element);
        press(button, 1);
        yield* until(() => nameOf(element) === "Stopping");
        expect(sendButton(element)).toBe(button);
        expect(button.getAttribute("aria-disabled")).toBe("true");
        press(button, 1);
        yield* settled(() => daemon.interrupted.length > 1);
        expect(daemon.interrupted).toStrictEqual([s1]);

        yield* mark(daemon, "run-end");
        yield* until(() => nameOf(element) === "Send");
        expect(alerts(element)).toStrictEqual([]);

        yield* mark(daemon, "run-start");
        yield* until(() => nameOf(element) === "Stop");
      }).pipe(Effect.scoped),
  );

  it.effect("is no error when pico answers Idle, as the run ended by itself", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s1);
      yield* mark(daemon, "run-start");
      yield* until(() => nameOf(element) === "Stop");
      yield* daemon.answerInterruptNext({ _tag: "Idle" });
      press(sendButton(element), 1);
      yield* mark(daemon, "run-end");
      yield* until(() => nameOf(element) === "Send");
      expect(daemon.interrupted).toStrictEqual([s1]);
      expect(alerts(element)).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "shows why a stop failed and offers Stop again, until the next stop or the end of that run",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element } = yield* show(daemon, s1);
        yield* mark(daemon, "run-start");
        yield* until(() => nameOf(element) === "Stop");

        yield* daemon.answerInterruptNext({ _tag: "Failed", message: "interrupt refused" });
        press(sendButton(element), 1);
        yield* until(() => alerts(element).length === 1);
        expect(alerts(element)).toStrictEqual(["Stopping failed: interrupt refused"]);
        expect(nameOf(element)).toBe("Stop");

        yield* daemon.answerInterruptNext({ _tag: "Offline", reason: "lost the connection" });
        press(sendButton(element), 1);
        yield* until(() => alerts(element)[0] === "Stopping failed: lost the connection");
        expect(alerts(element)).toHaveLength(1);

        press(sendButton(element), 1);
        yield* until(() => daemon.interrupted.length === 3 && alerts(element).length === 0);
        expect(alerts(element)).toStrictEqual([]);
        expect(nameOf(element)).toBe("Stopping");

        yield* mark(daemon, "run-end");
        yield* until(() => nameOf(element) === "Send");

        yield* mark(daemon, "run-start");
        yield* until(() => nameOf(element) === "Stop");
        yield* daemon.answerInterruptNext({ _tag: "Failed", message: "again" });
        press(sendButton(element), 1);
        yield* until(() => alerts(element).length === 1);
        yield* mark(daemon, "run-end");
        yield* mark(daemon, "run-start");
        yield* until(() => alerts(element).length === 0 && nameOf(element) === "Stop");
        expect(alerts(element)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stops only on a click that is the first of a press, and never on Enter in the field or a held Enter on the button",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element, field } = yield* show(daemon, s1);
        yield* mark(daemon, "run-start");
        yield* until(() => nameOf(element) === "Stop");

        const enter = new dom.KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        });
        field.dispatchEvent(enter);
        const held = new dom.KeyboardEvent("keydown", {
          key: "Enter",
          repeat: true,
          bubbles: true,
          cancelable: true,
        });
        sendButton(element).dispatchEvent(held);
        expect(held.defaultPrevented).toBe(true);
        press(sendButton(element), 2);
        press(sendButton(element), 3);
        yield* settled(() => daemon.interrupted.length > 0);
        expect(daemon.interrupted).toStrictEqual([]);

        press(sendButton(element), 0);
        yield* until(() => daemon.interrupted.length === 1);
      }).pipe(Effect.scoped),
  );

  it.effect("a double click on Send sends once and stops nothing", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element, field } = yield* show(daemon, s1);
      yield* mark(daemon, "run-start");
      typeInto(field, "hello");
      yield* until(() => fieldText(field) === "hello" && nameOf(element) === "Send");
      press(sendButton(element), 1);
      yield* until(() => nameOf(element) === "Stop");
      press(sendButton(element), 2);
      yield* settled(() => daemon.interrupted.length > 0);
      expect(daemon.sent).toHaveLength(1);
      expect(daemon.interrupted).toStrictEqual([]);
      expect(fieldText(messageField(element))).toBe("");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "shows Stopping in every composer of the session at once, and one stop is one interrupt",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { show: open } = yield* openWindow(daemon);
        const first = yield* open(s1);
        const second = yield* open(s1);
        yield* mark(daemon, "run-start");
        yield* until(() => nameOf(first.element) === "Stop" && nameOf(second.element) === "Stop");

        press(sendButton(second.element), 1);
        press(sendButton(first.element), 1);
        yield* until(
          () => nameOf(second.element) === "Stopping" && nameOf(first.element) === "Stopping",
        );
        expect(sendButton(first.element).getAttribute("aria-disabled")).toBe("true");
        press(sendButton(first.element), 1);
        yield* settled(() => daemon.interrupted.length > 1);
        expect(daemon.interrupted).toStrictEqual([s1]);

        yield* mark(daemon, "run-end");
        yield* until(() => nameOf(first.element) === "Send" && nameOf(second.element) === "Send");
      }).pipe(Effect.scoped),
  );

  it.effect("shows why a stop failed in every composer of the session", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { show: open } = yield* openWindow(daemon);
      const first = yield* open(s1);
      const second = yield* open(s1);
      yield* mark(daemon, "run-start");
      yield* until(() => nameOf(first.element) === "Stop" && nameOf(second.element) === "Stop");
      yield* daemon.answerInterruptNext({ _tag: "Failed", message: "interrupt refused" });
      press(sendButton(first.element), 1);
      yield* until(() => alerts(first.element).length === 1 && alerts(second.element).length === 1);
      expect(alerts(second.element)).toStrictEqual(["Stopping failed: interrupt refused"]);
    }).pipe(Effect.scoped),
  );

  it.effect("stops the session the run belongs to, whatever id the composer was given", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.move(s1, s2);
      const { element } = yield* show(daemon, s1);
      yield* daemon.record({ session: s2, id: "run-start", text: "" }, "run-start");
      yield* until(() => nameOf(element) === "Stop");
      press(sendButton(element), 1);
      yield* until(() => daemon.interrupted.length === 1);
      expect(daemon.interrupted).toStrictEqual([s2]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "shows Stop only in the composer of the session with the run, and stops that session alone",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { show: open } = yield* openWindow(daemon);
        const first = yield* open(s1);
        const second = yield* open(s2);
        yield* mark(daemon, "run-start");
        yield* until(() => nameOf(first.element) === "Stop");
        yield* settled(() => nameOf(second.element) !== "Send");
        expect(nameOf(second.element)).toBe("Send");
        press(sendButton(first.element), 1);
        yield* until(() => daemon.interrupted.length === 1);
        yield* settled(() => daemon.interrupted.length > 1);
        expect(daemon.interrupted).toStrictEqual([s1]);
        expect(nameOf(second.element)).toBe("Send");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "follows the session it is given: Send for one without a run, Stop for the one with",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element, switchTo } = yield* show(daemon, s1);
        yield* mark(daemon, "run-start");
        yield* until(() => nameOf(element) === "Stop");
        switchTo(s2);
        yield* until(() => nameOf(element) === "Send");
        switchTo(s1);
        yield* until(() => nameOf(element) === "Stop");
      }).pipe(Effect.scoped),
  );

  it.effect("stops the session it was clicked in when the composer is given another at once", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element, switchTo } = yield* show(daemon, s1);
      yield* mark(daemon, "run-start");
      yield* until(() => nameOf(element) === "Stop");
      press(sendButton(element), 1);
      switchTo(s2);
      yield* until(() => daemon.interrupted.length === 1);
      expect(daemon.interrupted).toStrictEqual([s1]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "goes on with a stop whose composer closed, and shows its end to the composer opened after",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { show: open } = yield* openWindow(daemon);
        const first = yield* open(s1);
        yield* mark(daemon, "run-start");
        yield* until(() => nameOf(first.element) === "Stop");
        const release = yield* daemon.holdInterruptNext;
        yield* daemon.answerInterruptNext({ _tag: "Failed", message: "interrupt refused" });
        press(sendButton(first.element), 1);
        yield* until(() => daemon.interrupted.length === 1);
        first.close();

        const second = yield* open(s1);
        yield* until(() => nameOf(second.element) === "Stopping");
        yield* release;
        yield* until(() => alerts(second.element).length === 1);
        expect(alerts(second.element)).toStrictEqual(["Stopping failed: interrupt refused"]);
        expect(nameOf(second.element)).toBe("Stop");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends as Send when the interrupt of a closed composer is answered and the run ends",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { show: open } = yield* openWindow(daemon);
        const first = yield* open(s1);
        yield* mark(daemon, "run-start");
        yield* until(() => nameOf(first.element) === "Stop");
        const release = yield* daemon.holdInterruptNext;
        press(sendButton(first.element), 1);
        yield* until(() => daemon.interrupted.length === 1);
        first.close();
        const second = yield* open(s1);
        yield* until(() => nameOf(second.element) === "Stopping");
        yield* release;
        yield* mark(daemon, "run-end");
        yield* until(() => nameOf(second.element) === "Send");
        expect(alerts(second.element)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("offers Stop again when the interrupt breaks instead of answering", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s1);
      yield* mark(daemon, "run-start");
      yield* until(() => nameOf(element) === "Stop");
      yield* daemon.answerInterruptNext({ _tag: "Defect" });
      press(sendButton(element), 1);
      yield* until(() => daemon.interrupted.length === 1);
      yield* until(() => nameOf(element) === "Stop");
      press(sendButton(element), 1);
      yield* until(() => daemon.interrupted.length === 2);
      expect(nameOf(element)).toBe("Stopping");
    }).pipe(Effect.scoped),
  );

  it.effect("leaves the stop of a later run alone when an earlier run interrupt fails late", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s1);
      yield* mark(daemon, "run-start");
      yield* until(() => nameOf(element) === "Stop");
      const release = yield* daemon.holdInterruptNext;
      yield* daemon.answerInterruptNext({ _tag: "Failed", message: "late" });
      press(sendButton(element), 1);
      yield* until(() => daemon.interrupted.length === 1);
      yield* mark(daemon, "run-end");
      yield* mark(daemon, "run-start");
      yield* until(() => nameOf(element) === "Stop");
      press(sendButton(element), 1);
      yield* until(() => nameOf(element) === "Stopping");
      expect(daemon.interrupted).toHaveLength(2);

      yield* release;
      yield* settled(() => false);
      expect(nameOf(element)).toBe("Stopping");
      expect(alerts(element)).toStrictEqual([]);
      press(sendButton(element), 1);
      yield* settled(() => daemon.interrupted.length > 2);
      expect(daemon.interrupted).toHaveLength(2);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "is disabled while pico is away and ignores a click then, and works again once it is back",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element } = yield* show(daemon, s1);
        yield* mark(daemon, "run-start");
        yield* until(() => nameOf(element) === "Stop");
        expect(sendButton(element).getAttribute("aria-disabled")).toBeNull();

        yield* daemon.setAway(true);
        yield* until(() => sendButton(element).getAttribute("aria-disabled") === "true");
        expect(nameOf(element)).toBe("Stop");
        press(sendButton(element), 1);
        yield* settled(() => daemon.interrupted.length > 0);
        expect(daemon.interrupted).toStrictEqual([]);
        expect(alerts(element)).toStrictEqual([]);

        yield* daemon.setAway(false);
        yield* until(() => sendButton(element).getAttribute("aria-disabled") === null);
        press(sendButton(element), 1);
        yield* until(() => nameOf(element) === "Stopping");
        expect(daemon.interrupted).toStrictEqual([s1]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails a click with its reason, and then disables Stop, when pico goes away unheard",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element } = yield* show(daemon, s1);
        yield* mark(daemon, "run-start");
        yield* until(() => nameOf(element) === "Stop");
        yield* daemon.setAway(true);
        press(sendButton(element), 1);
        yield* until(() => alerts(element).length === 1);
        expect(alerts(element)).toStrictEqual(["Stopping failed: lost the connection"]);
        expect(nameOf(element)).toBe("Stop");
        yield* until(() => sendButton(element).getAttribute("aria-disabled") === "true");
      }).pipe(Effect.scoped),
  );

  it.effect("is not away when pico answers the question with a failure", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s1);
      yield* daemon.refuseModel({ _tag: "Failed", message: "no such action" });
      yield* mark(daemon, "run-start");
      yield* until(() => nameOf(element) === "Stop");
      yield* until(() => daemon.asked.length > 1);
      expect(sendButton(element).getAttribute("aria-disabled")).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("is not disabled before pico has answered the question", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s1);
      const release = yield* daemon.holdModelNext;
      yield* mark(daemon, "run-start");
      yield* until(() => nameOf(element) === "Stop");
      yield* until(() => daemon.asked.length === 1);
      yield* settled(() => false);
      expect(sendButton(element).getAttribute("aria-disabled")).toBeNull();
      press(sendButton(element), 1);
      yield* until(() => daemon.interrupted.length === 1);
      yield* release;
    }).pipe(Effect.scoped),
  );

  it.effect("asks pico about nothing while no Stop button is shown", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element, field } = yield* show(daemon, s1);
      yield* settled(() => daemon.asked.length > 0);
      expect(daemon.asked).toStrictEqual([]);

      yield* mark(daemon, "run-start");
      yield* until(() => nameOf(element) === "Stop");
      yield* until(() => daemon.asked.length > 0);
      const asked = daemon.asked.length;
      typeInto(field, "hi");
      yield* until(() => nameOf(element) === "Send");
      yield* settled(() => false);
      const afterText = daemon.asked.length;
      yield* settled(() => false);
      expect(daemon.asked.length).toBe(afterText);
      expect(afterText).toBeGreaterThanOrEqual(asked);

      yield* mark(daemon, "run-end");
      yield* settled(() => false);
      expect(daemon.asked.length).toBe(afterText);
    }).pipe(Effect.scoped),
  );
});
