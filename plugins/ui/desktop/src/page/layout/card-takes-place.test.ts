// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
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
  const takePlace = (withAnswer = true) => {
    if (withAnswer) addAnswer();
    const question = document.createElement("h2");
    question.tabIndex = -1;
    question.setAttribute("aria-label", "Question");
    question.setAttribute("data-focus-heir", "");
    if (!withAnswer) question.setAttribute("data-autofocus", "");
    tab()?.append(question);
    greeting()?.remove();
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

  it.effect("ends in the answer field", () =>
    Effect.gen(function* () {
      yield* landed;
      takePlace();
      yield* looked;
      expect(focused()).toBe("Answer");
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  for (const act of ["keydown", "pointerdown", "input"] as const)
    it.effect(`leaves the focus on the question after a ${act} of the person`, () =>
      Effect.gen(function* () {
        yield* landed;
        document.dispatchEvent(new Event(act, { bubbles: true }));
        takePlace();
        yield* looked;
        expect(focused()).toBe("Question");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
    );

  it.effect("keeps a focus that something else moved to another control of the tab", () =>
    Effect.gen(function* () {
      yield* landed;
      const other = document.createElement("button");
      other.setAttribute("aria-label", "Other");
      tab()?.append(other);
      other.focus();
      takePlace();
      yield* looked;
      expect(focused()).toBe("Other");
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  for (const how of ["pressed elsewhere", "moved by other means"] as const) {
    it.effect(
      `does not pull the focus into a field that appears later when the person ${how} after a card with no such field took the place`,
      () =>
        Effect.gen(function* () {
          yield* landed;
          takePlace(false);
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

  it.effect("leaves the focus where the person moved it when a card takes the place", () =>
    Effect.gen(function* () {
      yield* landed;
      const moved = elsewhere("textarea");
      yield* looked;
      takePlace();
      yield* looked;
      expect(document.activeElement).toBe(moved);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
