// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import { fieldText, messageField, settled, typeInto } from "@usepico/composer-ui/testing";
import type { Element as DomElement } from "happy-dom";
import { daemonDouble, openWindow, ownPicker, refusals, show } from "../test/composer.ts";
import { fable, newDraft, picoWith } from "../test/pico.ts";
import {
  attach,
  model,
  send,
  s1,
  s2,
  dom,
  idle,
  left,
  right,
  arranging,
  ownSend,
  ownAttach,
  own,
  press,
  state,
  until,
  rowIs,
  mark,
  names,
} from "../test/row.ts";

describe("a press on a plugin's send button", () => {
  it.effect("sends once on Send, whether the view emits Pressed once or twice in one task", () =>
    Effect.gen(function* () {
      for (const emits of [1, 2]) {
        const daemon = yield* daemonDouble;
        const view = ownSend({ emits });
        const { element, field } = yield* show(daemon, s1, undefined, [view]);
        typeInto(field, "hello");
        yield* settled(() => fieldText(field) === "hello");
        press(element, "[data-own-send]");
        yield* until(() => daemon.sent.length === 1);
        yield* idle;
        expect(view.emitted()).toBe(emits);
        expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["hello"]);
        expect(daemon.interrupted).toStrictEqual([]);
      }
    }).pipe(Effect.scoped),
  );

  it.effect(
    "sends once and stops nothing when the run is open and the view emits Pressed twice",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element, field } = yield* show(daemon, s1, undefined, [ownSend({ emits: 2 })]);
        yield* mark(daemon, "run-start");
        typeInto(field, "hello");
        yield* until(() => state(element) === "Send" && fieldText(field) === "hello");
        press(element, "[data-own-send]");
        yield* until(() => state(element) === "Stop");
        yield* idle;
        expect(daemon.sent).toHaveLength(1);
        expect(daemon.interrupted).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("stops the run once on Stop, however often the view emits Pressed in one task", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const view = ownSend({ emits: 2 });
      const { element } = yield* show(daemon, s1, undefined, [view]);
      yield* mark(daemon, "run-start");
      yield* until(() => state(element) === "Stop");
      press(element, "[data-own-send]");
      yield* until(() => state(element) === "Stopping");
      yield* idle;
      expect(view.emitted()).toBe(2);
      expect(daemon.interrupted).toStrictEqual([s1]);
    }).pipe(Effect.scoped),
  );

  it.effect("does nothing on Stopping, and nothing on Stop while pico is away", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s1, undefined, [ownSend()]);
      yield* mark(daemon, "run-start");
      yield* until(() => state(element) === "Stop");
      yield* daemon.setAway(true);
      yield* settled(() => false);
      press(element, "[data-own-send]");
      yield* idle;
      expect([state(element), daemon.interrupted]).toStrictEqual(["Stop", []]);
      expect(element.querySelectorAll('[role="alert"]')).toHaveLength(0);
      yield* daemon.setAway(false);
      yield* settled(() => false);
      press(element, "[data-own-send]");
      yield* until(() => state(element) === "Stopping");
      press(element, "[data-own-send]");
      yield* idle;
      expect(daemon.interrupted).toStrictEqual([s1]);
    }).pipe(Effect.scoped),
  );

  it.effect("takes a press its view emits after Stop is drawn as a press of Stop", () =>
    Effect.gen(function* () {
      const latch = yield* Latch.make(false);
      const daemon = yield* daemonDouble;
      const { element, field } = yield* show(daemon, s1, undefined, [ownSend({ latch })]);
      yield* mark(daemon, "run-start");
      typeInto(field, "hello");
      yield* until(() => state(element) === "Send" && fieldText(field) === "hello");
      press(element, "[data-late]");
      press(element, "[data-own-send]");
      yield* latch.open;
      yield* until(() => state(element) === "Stopping");
      yield* idle;
      expect([daemon.sent.length, daemon.interrupted]).toStrictEqual([1, [s1]]);
    }).pipe(Effect.scoped),
  );

  it.effect("stops on a press of Stop after a press that sent, as the user's second press", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element, field } = yield* show(daemon, s1, undefined, [ownSend()]);
      yield* mark(daemon, "run-start");
      typeInto(field, "hello");
      yield* until(() => state(element) === "Send" && fieldText(field) === "hello");
      press(element, "[data-own-send]");
      yield* until(() => state(element) === "Stop");
      press(element, "[data-own-send]");
      yield* until(() => daemon.interrupted.length === 1);
      expect([daemon.sent.length, daemon.interrupted]).toStrictEqual([1, [s1]]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the second click of a double click from the view while Stop is shown, and lets it through while Send is shown",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element, field } = yield* show(daemon, s1, undefined, [ownSend()]);
        const heard: Array<number> = [];
        yield* mark(daemon, "run-start");
        yield* until(() => state(element) === "Stop");
        const button = own(element);
        button?.addEventListener("click", (event) =>
          heard.push((event as unknown as MouseEvent).detail),
        );
        press(element, "[data-own-send]", 1);
        press(element, "[data-own-send]", 2);
        expect(heard).toStrictEqual([1]);
        yield* mark(daemon, "run-end");
        yield* until(() => state(element) === "Send");
        typeInto(field, "hello");
        yield* until(() => fieldText(field) === "hello");
        press(element, "[data-own-send]", 2);
        expect(heard).toStrictEqual([1, 2]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "tells the view whether the draft is empty and whether Send can be pressed, and names the note that says why not",
    () =>
      Effect.gen(function* () {
        const ready = yield* show(yield* daemonDouble, s1, undefined, [ownSend()]);
        const readyAttr = (name: string) => own(ready.element)?.getAttribute(name);
        expect([readyAttr("data-disabled"), readyAttr("aria-describedby")]).toStrictEqual([
          "false",
          null,
        ]);
        const pico = yield* picoWith([newDraft(s1, "", null)], [ownSend()]);
        const { element, field } = yield* pico.window.show(s1);
        const attr = (name: string) => own(element)?.getAttribute(name);
        expect(attr("data-empty")).toBe("true");
        typeInto(field, "hello");
        yield* until(() => attr("data-empty") === "false");
        expect(attr("data-disabled")).toBe("true");
        const note = element.querySelector(`[id="${attr("aria-describedby")}"]`);
        expect(note?.textContent).toBe("Select a model to send the first message.");
      }).pipe(Effect.scoped),
  );

  it.effect("sends nothing for a draft whose model is not chosen", () =>
    Effect.gen(function* () {
      const pico = yield* picoWith([newDraft(s1, "hello", null)], [ownSend()]);
      const { element, field } = yield* pico.window.show(s1);
      press(element, "[data-own-send]");
      yield* idle;
      expect([pico.calls, pico.sent]).toStrictEqual([[], []]);
      expect(fieldText(field)).toBe("hello");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "asks the page for a workspace once for each press while one is awaited, and sends nothing",
    () =>
      Effect.gen(function* () {
        const draft = newDraft(s1, "hello");
        const pico = yield* picoWith(
          [{ ...draft, start: { workspace: null, model: fable } }],
          [ownSend()],
        );
        const { element, field, asked, ask, answer } = yield* pico.window.show(s1);
        press(element, "[data-own-send]");
        yield* settled(() => asked() === 1);
        press(element, "[data-own-send]");
        yield* idle;
        expect([asked(), ask(), pico.calls]).toStrictEqual([1, 1, []]);
        answer({ ask: ask(), outcome: "withdrawn" });
        yield* idle;
        press(element, "[data-own-send]");
        yield* settled(() => asked() === 2);
        expect([asked(), pico.calls, fieldText(field)]).toStrictEqual([2, [], "hello"]);
      }).pipe(Effect.scoped),
  );

  it.effect("drops a press its view emits after the composer was given another session", () =>
    Effect.gen(function* () {
      const latch = yield* Latch.make(false);
      const pico = yield* picoWith(
        [newDraft(s1, "first"), newDraft(s2, "second")],
        [ownSend({ latch })],
      );
      const { element, switchTo } = yield* pico.window.show(s1);
      yield* mark(pico, "run-start");
      press(element, "[data-late]");
      switchTo(s2);
      yield* until(() => fieldText(messageField(element)) === "second");
      yield* latch.open;
      yield* idle;
      expect([pico.sent, pico.interrupted]).toStrictEqual([[], []]);
      expect(fieldText(messageField(element))).toBe("second");
    }).pipe(Effect.scoped),
  );

  it.effect("sends the first session's draft once when the composer is given another at once", () =>
    Effect.gen(function* () {
      const pico = yield* picoWith([newDraft(s1, "first"), newDraft(s2, "second")], [ownSend()]);
      const { element, switchTo } = yield* pico.window.show(s1);
      press(element, "[data-own-send]");
      switchTo(s2);
      yield* until(() => pico.sent.length === 1);
      yield* idle;
      expect(pico.sent.map(({ session, text }) => [session, text])).toStrictEqual([[s1, "first"]]);
      expect(pico.interrupted).toStrictEqual([]);
      expect(fieldText(messageField(element))).toBe("second");
    }).pipe(Effect.scoped),
  );

  it.effect("sends once for a button without a type, which also submits the form", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element, field } = yield* show(daemon, s1, undefined, [ownSend({ untyped: true })]);
      expect(own(element)?.hasAttribute("type")).toBe(false);
      yield* mark(daemon, "run-start");
      typeInto(field, "hello");
      yield* until(() => state(element) === "Send" && fieldText(field) === "hello");
      press(element, "[data-own-send]");
      element
        .querySelector("form")
        ?.dispatchEvent(new dom.Event("submit", { bubbles: true, cancelable: true }));
      yield* until(() => state(element) === "Stop");
      yield* idle;
      expect([daemon.sent.length, daemon.interrupted]).toStrictEqual([1, []]);
    }).pipe(Effect.scoped),
  );

  it.effect("sends nothing for a form submit that no press made", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element, field } = yield* show(daemon, s1);
      typeInto(field, "hello");
      yield* settled(() => fieldText(field) === "hello");
      element
        .querySelector("form")
        ?.dispatchEvent(new dom.Event("submit", { bubbles: true, cancelable: true }));
      yield* idle;
      expect(daemon.sent).toStrictEqual([]);
      expect(fieldText(field)).toBe("hello");
    }).pipe(Effect.scoped),
  );
});

describe("a composer opened after the hook answered", () => {
  it.effect("shows the arranged row from its first frame, with no frame of pico's own list", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { show: open } = yield* openWindow(daemon, ownPicker, undefined, [
        arranging("acme/zed", () => [left(send), right(attach), left(model)]),
      ]);
      const first = yield* open(s1);
      yield* rowIs(first.element, ["send", "model", "attach"]);
      const frames: Array<string> = [];
      const sample = Effect.sync(() => {
        for (const other of dom.document.body.children) {
          if (other === (first.element as unknown)) continue;
          const row = names(other as unknown as DomElement).join();
          if (row !== "" && frames.at(-1) !== row) frames.push(row);
        }
      }).pipe(Effect.andThen(Effect.yieldNow), Effect.forever, Effect.forkChild);
      const sampling = yield* sample;
      const second = yield* open(s2);
      yield* idle;
      yield* Fiber.interrupt(sampling);
      expect(names(second.element)).toStrictEqual(["send", "model", "attach"]);
      expect(frames).toStrictEqual(["send,model,attach"]);
    }).pipe(Effect.scoped),
  );
});

describe("the attach item", () => {
  it.effect("refuses a chosen file that is no image as the picker does", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s1, undefined, [
        ownAttach([new File(["x"], "x.pdf", { type: "application/pdf" })]),
      ]);
      press(element, "[data-own-attach]");
      yield* settled(() => refusals(element).length > 0);
      expect(refusals(element)).toStrictEqual([
        "x.pdf is not a supported image type. Attach PNG, JPEG, GIF or WebP images.",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("drops a file its view chose after the composer was given another session", () =>
    Effect.gen(function* () {
      const latch = yield* Latch.make(false);
      const daemon = yield* daemonDouble;
      const { element, switchTo } = yield* show(daemon, s1, undefined, [
        ownAttach([new File(["a"], "a.png", { type: "image/png" })], latch),
      ]);
      press(element, "[data-late]");
      switchTo(s2);
      yield* idle;
      yield* latch.open;
      yield* idle;
      expect(daemon.added).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("takes a chosen image into the draft", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s1, undefined, [
        ownAttach([new File(["a"], "a.png", { type: "image/png" })]),
      ]);
      press(element, "[data-own-attach]");
      yield* settled(() => daemon.added.length === 1);
      expect(daemon.added).toStrictEqual(["a"]);
    }).pipe(Effect.scoped),
  );

  it.effect("still takes a pasted image when the row has no attach item", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s1, undefined, [
        arranging("acme/zed", (items) => items.filter(({ type }) => type !== attach)),
      ]);
      yield* until(() => element.querySelector('input[type="file"]') === null);
      const event = new dom.Event("paste", { bubbles: true, cancelable: true });
      Object.assign(event, {
        clipboardData: {
          files: [new File(["p"], "p.png", { type: "image/png" })],
          getData: () => "",
        },
      });
      messageField(element)?.dispatchEvent(event);
      yield* settled(() => daemon.added.length === 1);
      expect(daemon.added).toStrictEqual(["p"]);
    }).pipe(Effect.scoped),
  );
});
