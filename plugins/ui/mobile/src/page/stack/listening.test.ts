// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { StackStore } from "@usepico/ui-mobile/stack-store";
import { deviceStore, registerStackHooks, show } from "../../../test/stack.ts";

registerStackHooks();

describe("what the phone's stack tells the app while it starts", () => {
  it.effect(
    "says nothing of where the page is while the stack loads, even when a dialog opens then",
    () =>
      Effect.gen(function* () {
        const loading = yield* Deferred.make<void>();
        const slow = StackStore.of({
          load: Effect.as(Deferred.await(loading), { pages: [], saved: true }),
          save: () => {},
          written: Effect.void,
        });
        const shown = yield* Effect.forkChild(show.pipe(Effect.provideService(StackStore, slow)));
        yield* Effect.yieldNow.pipe(Effect.repeat({ times: 20 }));
        const dialog = document.createElement("div");
        dialog.setAttribute("role", "dialog");
        document.body.append(dialog);
        // The observer of the page hands its report to the next animation frame.
        yield* Effect.promise(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
        yield* Deferred.succeed(loading, undefined);
        const phone = yield* Fiber.join(shown);
        expect(phone.said.slice(0, 2)).toStrictEqual(["listens", "atRoot"]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
