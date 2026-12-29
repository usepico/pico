import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { untilSleeping } from "@usepico/kernel/testing";

export const passing = (ms: number) => Effect.andThen(untilSleeping(ms), TestClock.adjust(ms));

export const finishing = <A, E>(fiber: Fiber.Fiber<A, E>, ms: number) =>
  Effect.raceFirst(Fiber.join(fiber), Effect.forever(passing(ms)));

export const refusal = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;
