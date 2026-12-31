// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isHighlighted, paint, type PaintUnit } from "@usepico/highlight";

let observed: Array<Element> = [];
let frames: Array<() => void> = [];
let stopFrames = false;

beforeEach(() => {
  observed = [];
  frames = [];
  stopFrames = false;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe(element: Element) {
        observed.push(element);
      }
      disconnect() {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => {
    if (!stopFrames) frames.push(run);
    return 0;
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const frame = () => {
  const now = frames.splice(0);
  for (const run of now) run();
};

// A unit is one div holding one span of text; `top` is where its box sits on the page.
const unit = (text: string, source: number, top: number): PaintUnit => {
  const element = document.createElement("div");
  const target = document.createElement("span");
  target.textContent = text;
  element.append(target);
  element.getBoundingClientRect = () => ({ top, bottom: top + 20 }) as DOMRect;
  document.body.append(element);
  return { element, pieces: [{ target, source, start: 0, end: text.length }] };
};

const colored = (unit: PaintUnit) => unit.element.querySelector("span span") !== null;

const code = ["const a = 1;\n", "const b = 2;\n", "const c = 3;\n", "const d = 4;\n"];

describe("paint", () => {
  it("colors a unit that needs both sides of its hunk before the first frame is drawn", () => {
    const container = document.body;
    const near = unit("const a = 1;", 1, 0);
    const alsoNear = unit("const b = 2;", 0, 20);
    const far = unit("const c = 3;", 3, 100000);
    paint(container, "ts", code, [near, alsoNear, far]);
    expect(colored(near)).toBe(false);
    frame();
    expect(colored(near)).toBe(true);
    expect(colored(alsoNear)).toBe(true);
    expect(colored(far)).toBe(false);
  });

  it("colors units from a timer when the window draws no frames, and does nothing when it is stopped first", () => {
    stopFrames = true;
    const first = unit("const a = 1;", 0, 0);
    paint(document.body, "ts", code, [first]);
    expect(colored(first)).toBe(false);
    vi.advanceTimersByTime(100);
    expect(colored(first)).toBe(true);
    const second = unit("const a = 1;", 0, 0);
    const stop = paint(document.body, "ts", code, [second]);
    stop();
    vi.advanceTimersByTime(100);
    expect(colored(second)).toBe(false);
  });

  it("leaves a text as it is for a language it does not know", () => {
    const plain = unit("const a = 1;", 0, 0);
    paint(document.body, "no-such-language", code, [plain]);
    frame();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(100);
    expect(colored(plain)).toBe(false);
    expect(isHighlighted("ts")).toBe(true);
    expect(isHighlighted("ansi")).toBe(false);
    expect(isHighlighted("no-such-language")).toBe(false);
  });
});
