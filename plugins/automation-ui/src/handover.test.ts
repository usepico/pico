import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Handover, handover } from "./ui/handover.ts";

const next = (taken: Stream.Stream<unknown>) =>
  Stream.runHead(taken).pipe(Effect.timeoutOption("50 millis"), Effect.map(Option.flatten));

it.live(
  "gives the payload of Start again to the first page of the automation that takes it, and to no later one",
  () =>
    Effect.gen(function* () {
      const { give, taken } = yield* Handover;
      yield* give("acme/ci/check", { repo: "acme/shop" });
      expect(yield* next(taken("acme/ci/check"))).toStrictEqual(Option.some({ repo: "acme/shop" }));
      expect(yield* next(taken("acme/ci/check"))).toStrictEqual(Option.none());
      expect(yield* next(taken("acme/ci/merge"))).toStrictEqual(Option.none());
    }).pipe(Effect.provide(handover)),
);
