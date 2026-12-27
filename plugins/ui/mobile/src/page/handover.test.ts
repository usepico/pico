// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { browserHandover } from "@usepico/ui-mobile/handover";

const showing = (state: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
  document.dispatchEvent(new Event("visibilitychange"));
  dispatchEvent(new Event("visibilitychange"));
};

it.effect(
  "lets the page go while the user has not touched it, not after a touch or a key, and again once the app has left the front and come back",
  () =>
    Effect.gen(function* () {
      showing("visible");
      const handover = browserHandover(Effect.void);
      expect(yield* handover.mayGo).toBe(true);
      document.body.dispatchEvent(new Event("keydown", { bubbles: true }));
      expect(yield* handover.mayGo).toBe(false);
      showing("hidden");
      expect(yield* handover.mayGo).toBe(true);
      showing("visible");
      expect(yield* handover.mayGo).toBe(true);
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      expect(yield* handover.mayGo).toBe(false);
    }),
);

it.effect(
  "waits for the moment while the page is touched, and ends once the app leaves the front",
  () =>
    Effect.gen(function* () {
      showing("visible");
      const handover = browserHandover(Effect.void);
      document.body.dispatchEvent(new Event("focusin", { bubbles: true }));
      const waiting = yield* Effect.forkChild(handover.moment);
      yield* Effect.yieldNow.pipe(Effect.repeat({ times: 20 }));
      expect(waiting.pollUnsafe()).toBeUndefined();
      showing("hidden");
      yield* Fiber.join(waiting);
    }),
);
