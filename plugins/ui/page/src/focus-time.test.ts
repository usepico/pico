// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { keepFocus } from "./focus.ts";

const tab = () => {
  const content = document.createElement("div");
  content.className = "pico-tab";
  document.body.append(content);
  return content;
};

const home = (parent: HTMLElement, label = "Field") => {
  const element = document.createElement("textarea");
  element.setAttribute("aria-label", label);
  element.setAttribute("data-autofocus", "");
  parent.append(element);
  return element;
};

const label = () => document.activeElement?.getAttribute("aria-label");

const mutated = Effect.yieldNow.pipe(Effect.repeat({ times: 5 }), Effect.asVoid);

const activation = (isActive: boolean) =>
  Object.assign(navigator, { userActivation: { isActive } });

afterEach(() => {
  Reflect.deleteProperty(document, "activeElement");
  document.body.innerHTML = "";
  activation(false);
});

describe("an intent that never gets a home", () => {
  const later = (ms: number) => {
    const real = performance.now.bind(performance);
    const start = real();
    performance.now = () => start + ms;
    return Effect.addFinalizer(() =>
      Effect.sync(() => {
        performance.now = real;
      }),
    );
  };

  for (const [after, taken] of [
    [9_000, "Field"],
    [11_000, null],
  ] as const)
    it.effect(
      `${taken === null ? "does not take" : "still takes"} a home that appears after ${after / 1000} s`,
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            activation(true);
            const focus = yield* keepFocus;
            const content = tab();
            focus.opened(content);
            yield* later(after);
            home(content);
            yield* mutated;
            if (taken === null) expect(document.activeElement).toBe(document.body);
            else expect(label()).toBe(taken);
          }),
        ),
    );

  it.effect("keeps an intent that landed, however old", () =>
    Effect.scoped(
      Effect.gen(function* () {
        activation(true);
        const focus = yield* keepFocus;
        const content = tab();
        home(content);
        focus.opened(content);
        yield* later(60_000);
        content.prepend(home(content, "Answer"));
        yield* mutated;
        expect(label()).toBe("Answer");
      }),
    ),
  );

  it.effect("hands the focus to the card that replaces the field after more than 10 s", () =>
    Effect.scoped(
      Effect.gen(function* () {
        activation(true);
        const focus = yield* keepFocus;
        const content = tab();
        const field = home(content, "Message");
        focus.opened(content);
        yield* mutated;
        expect(label()).toBe("Message");
        yield* later(11_000);
        field.remove();
        Reflect.deleteProperty(document, "activeElement");
        home(content, "Answer");
        yield* mutated;
        expect(label()).toBe("Answer");
      }),
    ),
  );
});
