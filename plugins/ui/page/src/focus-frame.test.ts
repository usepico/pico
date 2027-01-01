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

const add = (parent: HTMLElement, tag: string, attributes: Record<string, string> = {}) => {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  parent.append(element);
  return element;
};

const home = (parent: HTMLElement) =>
  add(parent, "textarea", { "aria-label": "Field", "data-autofocus": "" });

const mutated = Effect.yieldNow.pipe(Effect.repeat({ times: 5 }), Effect.asVoid);

const activation = (isActive: boolean) =>
  Object.assign(navigator, { userActivation: { isActive } });

const watched = (element: HTMLElement) => {
  const attempts = { count: 0 };
  element.focus = () => void (attempts.count += 1);
  return attempts;
};

afterEach(() => {
  Reflect.deleteProperty(document, "activeElement");
  document.body.innerHTML = "";
  activation(false);
});

describe("a person who clicks into a frame", () => {
  // A frame takes the focus with a blur of the window and no focusin on the page.
  const intoFrame = () => {
    const frame = add(document.body, "iframe", { title: "View" });
    Object.defineProperty(document, "activeElement", { value: frame, configurable: true });
    window.dispatchEvent(new FocusEvent("blur"));
    return frame;
  };

  it.effect("ends the intent, although the frame sends no focusin to the window", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const focus = yield* keepFocus;
        const content = tab();
        activation(true);
        focus.opened(content);
        intoFrame();
        const attempts = watched(home(content));
        yield* mutated;
        expect(attempts.count).toBe(0);
      }),
    ),
  );

  it.effect("ends the wish of a command that has not opened its tab yet", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const focus = yield* keepFocus;
        const content = tab();
        const asked = performance.now();
        intoFrame();
        const attempts = watched(home(content));
        focus.shown(content, () => null, true, asked);
        yield* mutated;
        expect(attempts.count).toBe(0);
      }),
    ),
  );
});
