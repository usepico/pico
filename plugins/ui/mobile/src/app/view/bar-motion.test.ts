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

beforeEach(() => {
  document.body.innerHTML =
    '<div id="root"><nav class="pico-hbar"><svg data-host="a"></svg><svg data-host="b"></svg></nav></div>';
  left = { a: 100, b: 150 };
  reduced = false;
  started = [];
  globalThis.matchMedia = (() => ({ matches: reduced })) as never;
  Element.prototype.getAnimations = () => [];
  Element.prototype.animate = ((keyframes: Array<{ transform: string }>) => {
    started.push(keyframes[0]?.transform ?? "");
  }) as never;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const x = this.getAttribute("data-host");
    return { left: x === null ? 0 : (left[x] ?? 0), top: 0 } as DOMRect;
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
