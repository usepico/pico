// @vitest-environment happy-dom
import { beforeEach, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { glideIcons } from "@usepico/ui-mobile/bar-motion";

const root = () => {
  const found = document.querySelector<HTMLElement>("#root");
  if (found === null) throw new Error("no root");
  return found;
};

let left: Record<string, number> = {};
let reduced = false;
// The first keyframe of each animation that was started, in order.
let started: Array<string> = [];
// The glides that run: what each icon is shifted by, and how many were cancelled.
let running: Record<string, number> = {};
let cancelled = 0;
// How many times an animation that is not a glide, such as the breathing of a running host, was cancelled.
let otherCancelled = 0;

beforeEach(() => {
  document.body.innerHTML =
    '<div id="root"><nav class="pico-hbar"><svg data-host="a"></svg><svg data-host="b"></svg></nav></div>';
  left = { a: 100, b: 150 };
  reduced = false;
  started = [];
  running = {};
  cancelled = 0;
  otherCancelled = 0;
  globalThis.matchMedia = (() => ({ matches: reduced })) as never;
  Element.prototype.getAnimations = function (this: Element) {
    const shift = running[this.getAttribute("data-host") ?? ""];
    return shift === undefined ? [] : ([{ cancel: () => void (otherCancelled += 1) }] as never);
  };
  globalThis.getComputedStyle = ((element: Element) => {
    const shift = running[element.getAttribute("data-host") ?? ""];
    return { transform: shift === undefined ? "none" : `matrix(1, 0, 0, 1, ${shift}, 0)` };
  }) as never;
  Element.prototype.animate = ((keyframes: Array<{ transform: string }>) => {
    started.push(keyframes[0]?.transform ?? "");
    return { cancel: () => void (cancelled += 1) };
  }) as never;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const x = this.getAttribute("data-host");
    return { left: x === null ? 0 : (left[x] ?? 0) + (running[x] ?? 0), top: 0 } as DOMRect;
  };
  glideIcons(root());
});

// Ends after the observer of glideIcons has seen the change: observers run in the order they were made.
const render = Effect.promise(
  () =>
    new Promise<void>((resolve) => {
      const seen = new MutationObserver(() => {
        seen.disconnect();
        resolve();
      });
      seen.observe(root(), { childList: true });
      root().append(document.createElement("i"));
    }),
);

it.effect("moves an icon from where it stood to where a render put it", () =>
  Effect.gen(function* () {
    yield* render;
    expect(started).toStrictEqual([]);
    left = { a: 150, b: 100 };
    yield* render;
    expect(started).toStrictEqual(["translate(-50px, 0px)", "translate(50px, 0px)"]);
  }),
);

it.effect("leaves an icon that did not move, and every icon while Reduce Motion is on", () =>
  Effect.gen(function* () {
    yield* render;
    left = { a: 100, b: 100 };
    yield* render;
    expect(started).toStrictEqual(["translate(50px, 0px)"]);
    reduced = true;
    left = { a: 130, b: 100 };
    yield* render;
    expect(started).toStrictEqual(["translate(50px, 0px)"]);
  }),
);

it.effect("leaves a glide on its way when a render moves no icon", () =>
  Effect.gen(function* () {
    yield* render;
    left = { a: 150, b: 100 };
    yield* render;
    running = { a: -20, b: 20 };
    yield* render;
    expect(cancelled).toBe(0);
    expect(started).toHaveLength(2);
  }),
);

it.effect("starts an icon that moves again from where it is seen", () =>
  Effect.gen(function* () {
    yield* render;
    left = { a: 150, b: 100 };
    yield* render;
    running = { a: -20, b: 20 };
    left = { a: 200, b: 100 };
    yield* render;
    expect(cancelled).toBe(1);
    expect(started.at(-1)).toBe("translate(-70px, 0px)");
  }),
);

it.effect("cancels the glide it started and nothing else of an icon that moves again", () =>
  Effect.gen(function* () {
    yield* render;
    left = { a: 150, b: 100 };
    yield* render;
    running = { a: -20, b: 20 };
    left = { a: 200, b: 100 };
    yield* render;
    expect(otherCancelled).toBe(0);
  }),
);
