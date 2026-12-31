// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";
import {
  activation,
  deviceStore,
  elsewhere,
  focused,
  hello,
  looked,
  settled,
  show,
} from "../../../test/spaces.ts";

const ada = { feature: hello, props: { name: "Ada", times: "1" } };

describe("when a card takes the place of the field the window put the focus in", () => {
  const greeting = () => document.querySelector<HTMLElement>('[aria-label="Greeting"]');
  const tab = () => document.querySelector(".pico-tab");
  const addAnswer = () => {
    const answer = document.createElement("textarea");
    answer.setAttribute("aria-label", "Answer");
    answer.setAttribute("data-autofocus", "");
    tab()?.prepend(answer);
  };
  const takePlace = (order: "removed first" | "focused first" | "unfocused", withAnswer = true) => {
    if (withAnswer) addAnswer();
    const question = document.createElement("h2");
    question.tabIndex = -1;
    question.setAttribute("aria-label", "Question");
    tab()?.append(question);
    if (order === "focused first") question.focus();
    greeting()?.remove();
    if (order === "removed first") question.focus();
  };
  const landedWindow = Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => activation(false)));
    const { requests, close } = yield* show;
    activation(true);
    elsewhere("button");
    yield* Queue.offer(requests, { ...ada, where: "reuse", caller: null });
    yield* settled(() => greeting() !== null);
    yield* looked;
    expect(focused()).toBe("Greeting");
    return { close };
  });
  const landed = Effect.asVoid(landedWindow);

  const landedWithFrameHeld = Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => activation(false)));
    const frames: Array<FrameRequestCallback> = [];
    const real = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = (callback) => frames.push(callback);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        globalThis.requestAnimationFrame = real;
      }),
    );
    const { requests } = yield* show;
    activation(true);
    elsewhere("button");
    yield* Queue.offer(requests, { ...ada, where: "reuse", caller: null });
    yield* Effect.andThen(Effect.yieldNow, TestClock.adjust("20 millis")).pipe(
      Effect.repeat({ until: () => focused() === "Greeting", times: 1_000 }),
    );
    expect(focused()).toBe("Greeting");
    return () =>
      Effect.gen(function* () {
        for (const callback of frames.splice(0)) callback(0);
        yield* looked;
      });
  });

  for (const order of ["removed first", "focused first"] as const) {
    it.effect(
      `ends in the answer field in the frame after the landing when the field is ${order}`,
      () =>
        Effect.gen(function* () {
          const frame = yield* landedWithFrameHeld;
          takePlace(order);
          yield* frame();
          expect(focused()).toBe("Answer");
        }).pipe(Effect.provide(deviceStore), Effect.scoped),
    );

    it.effect(
      `leaves the focus on the question when the person typed in the frame after the landing and the card comes later, ${order}`,
      () =>
        Effect.gen(function* () {
          const frame = yield* landedWithFrameHeld;
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
          yield* frame();
          takePlace(order);
          yield* frame();
          expect(focused()).toBe("Question");
        }).pipe(Effect.provide(deviceStore), Effect.scoped),
    );

    it.effect(`ends in the answer field when the field is ${order}`, () =>
      Effect.gen(function* () {
        yield* landed;
        takePlace(order);
        yield* looked;
        expect(focused()).toBe("Answer");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
    );

    for (const act of ["keydown", "pointerdown", "input"] as const)
      it.effect(`leaves the focus on the question after a ${act} of the person, ${order}`, () =>
        Effect.gen(function* () {
          yield* landed;
          document.dispatchEvent(new Event(act, { bubbles: true }));
          takePlace(order);
          yield* looked;
          expect(focused()).toBe("Question");
        }).pipe(Effect.provide(deviceStore), Effect.scoped),
      );
  }

  it.effect(
    "lands in the answer field when the card focuses the question in the frame after the landing and the field goes a moment later",
    () =>
      Effect.gen(function* () {
        const frame = yield* landedWithFrameHeld;
        addAnswer();
        const question = document.createElement("h2");
        question.tabIndex = -1;
        question.setAttribute("aria-label", "Question");
        tab()?.append(question);
        question.focus();
        yield* frame();
        expect(focused()).toBe("Answer");
        greeting()?.remove();
        yield* frame();
        expect(focused()).toBe("Answer");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "lands in the answer field when the card comes after the frame that followed the landing",
    () =>
      Effect.gen(function* () {
        const frame = yield* landedWithFrameHeld;
        yield* frame();
        takePlace("removed first");
        yield* looked;
        expect(focused()).toBe("Answer");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  for (const card of [false, true]) {
    it.effect(
      `keeps a focus that something else moved to another control of the tab in the frame after the landing${card ? ", when the card takes the place of the field before the next frame" : ""}`,
      () =>
        Effect.gen(function* () {
          const frame = yield* landedWithFrameHeld;
          const other = document.createElement("button");
          other.setAttribute("aria-label", "Other");
          tab()?.append(other);
          other.focus();
          if (card) takePlace("unfocused");
          yield* frame();
          expect(focused()).toBe("Other");
          yield* frame();
          expect(focused()).toBe("Other");
        }).pipe(Effect.provide(deviceStore), Effect.scoped),
    );
  }

  it.effect("releases what it listens to when the window closes while it waits", () =>
    Effect.gen(function* () {
      const signals: Array<AbortSignal> = [];
      const real = document.addEventListener.bind(document);
      document.addEventListener = ((
        type: string,
        listener: EventListenerOrEventListenerObject,
        options?: boolean | AddEventListenerOptions,
      ) => {
        if (
          typeof options === "object" &&
          options.signal &&
          ["pointerdown", "input", "focusin"].includes(type)
        )
          signals.push(options.signal);
        real(type, listener, options);
      }) as typeof document.addEventListener;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          document.addEventListener = real;
        }),
      );
      const { close } = yield* landedWindow;
      yield* close;
      yield* looked;
      expect(signals.length).toBeGreaterThan(0);
      expect(signals.every((signal) => signal.aborted)).toBe(true);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  for (const how of ["pressed elsewhere", "moved by other means"] as const) {
    it.effect(
      `does not pull the focus into a field that appears later when the person ${how} after a card with no such field took the place`,
      () =>
        Effect.gen(function* () {
          yield* landed;
          takePlace("removed first", false);
          yield* looked;
          expect(focused()).toBe("Question");
          const moved = document.createElement("button");
          tab()?.append(moved);
          if (how === "pressed elsewhere")
            document.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
          moved.focus();
          yield* looked;
          addAnswer();
          yield* looked;
          expect(document.activeElement).toBe(moved);
        }).pipe(Effect.provide(deviceStore), Effect.scoped),
    );
  }

  it.effect(
    "ends the wait when the focus goes outside the tab, and lands in no field after that",
    () =>
      Effect.gen(function* () {
        yield* landed;
        addAnswer();
        greeting()?.remove();
        const outside = elsewhere("button");
        yield* looked;
        expect(document.activeElement).toBe(outside);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("leaves the focus where the person moved it, and does not pull it back later", () =>
    Effect.gen(function* () {
      yield* landed;
      const moved = elsewhere("textarea");
      yield* looked;
      expect(document.activeElement).toBe(moved);
      takePlace("removed first");
      yield* looked;
      expect(focused()).toBe("Question");
      expect(document.activeElement).not.toBe(moved);
      moved.focus();
      yield* looked;
      expect(document.activeElement).toBe(moved);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
