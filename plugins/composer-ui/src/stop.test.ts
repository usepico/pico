// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { messageField, sessionId, settled, typeInto } from "@usepico/composer-ui/testing";
import { daemonDouble, show } from "../test/composer.ts";
import type { Element as DomElement, Window } from "happy-dom";

const s1 = sessionId(1);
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
    "replaces Send while a run is open and the field is empty, and turns back to Send with text or an image, or once the run ended",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element, field } = yield* show(daemon, s1);
        expect(nameOf(element)).toBe("Send");
        const sendPath = sendButton(element).querySelector("path")?.getAttribute("d");

        yield* mark(daemon, "run-start");
        yield* until(() => nameOf(element) === "Stop");
        expect(sendButton(element).getAttribute("type")).toBe("button");
        expect(sendButton(element).querySelector("path")?.getAttribute("d")).not.toBe(sendPath);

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
    "shows why a stop failed and offers Stop again, until the next stop, the next message or the end of that run",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element, field } = yield* show(daemon, s1);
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
        yield* until(() => alerts(element).length === 0);
        expect(alerts(element)).toStrictEqual([]);
        expect(nameOf(element)).toBe("Stop");

        yield* daemon.answerInterruptNext({ _tag: "Failed", message: "once more" });
        press(sendButton(element), 1);
        yield* until(() => alerts(element).length === 1);
        typeInto(field, "hello");
        yield* until(() => nameOf(element) === "Send");
        (sendButton(element) as unknown as { click: () => void }).click();
        yield* until(() => alerts(element).length === 0 && daemon.sent.length === 1);
        expect(alerts(element)).toStrictEqual([]);
        expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["hello"]);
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
      yield* until(() => field.value === "hello" && nameOf(element) === "Send");
      press(sendButton(element), 1);
      yield* until(() => nameOf(element) === "Stop");
      press(sendButton(element), 2);
      yield* settled(() => daemon.interrupted.length > 0);
      expect(daemon.sent).toHaveLength(1);
      expect(daemon.interrupted).toStrictEqual([]);
      expect(messageField(element)?.value).toBe("");
    }).pipe(Effect.scoped),
  );

  it.effect("shows Stop in every composer of the session, and a stop in one shows in both", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const first = yield* show(daemon, s1);
      const second = yield* show(daemon, s1);
      yield* mark(daemon, "run-start");
      yield* until(() => nameOf(first.element) === "Stop" && nameOf(second.element) === "Stop");

      press(sendButton(second.element), 1);
      yield* until(() => nameOf(second.element) === "Stopping" && nameOf(first.element) === "Stop");
      yield* mark(daemon, "run-end");
      yield* until(() => nameOf(first.element) === "Send" && nameOf(second.element) === "Send");
      expect(daemon.interrupted).toStrictEqual([s1]);
    }).pipe(Effect.scoped),
  );
});
