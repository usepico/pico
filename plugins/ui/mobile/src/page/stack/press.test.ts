// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { keepPresses } from "@usepico/ui-mobile/press";

const [closed, open] = [874, 538];

let height = closed;
let page: HTMLElement;
let clicked: Array<string>;

const element = (selector: string) => {
  const found = page.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`no ${selector}`);
  return found;
};

const finger = (type: string, on: string, points: ReadonlyArray<readonly [number, number]> = []) =>
  element(on).dispatchEvent(
    new TouchEvent(type, {
      bubbles: true,
      cancelable: true,
      touches: points.map(([clientX, clientY]) => ({ clientX, clientY }) as Touch),
    }),
  );

// What WebKit does once a finger left the screen, unless the page took the touch.
const browserClicks = (on: string) => element(on).click();

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, "innerHeight", { configurable: true, get: () => height });
  height = open;
  clicked = [];
  page = document.createElement("main");
  page.innerHTML = `<p>text</p><textarea></textarea><button type="button"><i>Send</i></button>`;
  document.body.replaceChildren(page);
  page.addEventListener("click", ({ target }) => {
    clicked.push(target instanceof Element ? target.localName : "");
  });
  keepPresses(page, Effect.runFork);
  element("textarea").focus();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a press while the keyboard opens or closes", () => {
  it("clicks the button once, in place of the browser, when the page moved before the finger left", async () => {
    finger("touchstart", "i", [[345, 497]]);
    finger("touchmove", "i", [[349, 499]]);
    height = closed;
    expect(finger("touchend", "i")).toBe(false);
    await vi.runAllTimersAsync();
    expect(clicked).toStrictEqual(["button"]);
    expect(document.activeElement).toBe(document.body);
  });

  it("clicks the button, and not what came under the finger, when the page moved as the finger left", async () => {
    finger("touchstart", "button", [[345, 497]]);
    finger("touchend", "button");
    height = closed;
    browserClicks("p");
    await vi.runAllTimersAsync();
    expect(clicked).toStrictEqual(["button"]);
  });

  it("clicks the button when the page moved as the finger left and the browser clicks nothing", async () => {
    finger("touchstart", "button", [[345, 497]]);
    finger("touchend", "button");
    height = closed;
    await vi.runAllTimersAsync();
    expect(clicked).toStrictEqual(["button"]);
  });

  it("leaves the click to the browser when the browser finds the button, or the page did not move", async () => {
    finger("touchstart", "i", [[345, 497]]);
    expect(finger("touchend", "i")).toBe(true);
    browserClicks("i");
    height = closed;
    await vi.runAllTimersAsync();
    expect(clicked).toStrictEqual(["i"]);

    finger("touchstart", "i", [[345, 811]]);
    finger("touchend", "i");
    height = open;
    browserClicks("i");
    finger("touchstart", "button", [[345, 497]]);
    finger("touchend", "button");
    await vi.runAllTimersAsync();
    expect(clicked).toStrictEqual(["i", "i"]);
  });

  it("clicks nothing after a scroll, a second finger, or a touch iOS took away", async () => {
    const starts = [
      () => {
        finger("touchmove", "button", [[345, 440]]);
        finger("touchmove", "button", [[345, 497]]);
      },
      () =>
        finger("touchstart", "button", [
          [345, 497],
          [100, 300],
        ]),
      () => finger("touchcancel", "button"),
    ];
    for (const interrupt of starts) {
      height = open;
      finger("touchstart", "button", [[345, 497]]);
      interrupt();
      height = closed;
      expect(finger("touchend", "button")).toBe(true);
      await vi.runAllTimersAsync();
    }
    expect(clicked).toStrictEqual([]);
  });
});
