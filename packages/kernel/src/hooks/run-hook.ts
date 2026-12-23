import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type { Call, OnFailure } from "@usepico/kernel-api";
import type { Registration } from "./hook-registry.ts";
import { hookTimeout } from "./hook-timeout.ts";
import { withOwnServices } from "../own-services.ts";

export type Ran<A> =
  | { readonly _tag: "Returned"; readonly value: A }
  | { readonly _tag: "Failed"; readonly cause: Cause.Cause<unknown> }
  | { readonly _tag: "TimedOut"; readonly after: Duration.Duration }
  | { readonly _tag: "Mismatched"; readonly issue: string };

export type Unreturned = Exclude<Ran<unknown>, { readonly _tag: "Returned" }>;

export interface HookRun<A, F extends OnFailure = OnFailure> {
  readonly lingering: FiberSet.FiberSet<unknown, unknown>;
  readonly under: Call | undefined;
  readonly check: (value: unknown) => Effect.Effect<A, string>;
  readonly onFailure: F;
  readonly until?: (value: A) => boolean;
}

export interface Broken {
  readonly registration: Registration;
  readonly ran: Unreturned;
}

type BrokenBy<F extends OnFailure> = F extends "fail" ? Broken : never;

export const runHandler = <A>(
  { lingering, under, check }: HookRun<A>,
  registration: Registration,
  value: unknown,
): Effect.Effect<Ran<A>> =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const timeout = registration.options.timeout ?? hookTimeout;
      const fiber = yield* FiberSet.run(
        lingering,
        Effect.suspend(() => registration.handler(value)).pipe(
          withOwnServices(registration.services(under)),
          Effect.flatMap((returned) => Effect.result(check(returned))),
        ),
      );
      const ended = yield* restore(Effect.timeoutOption(Fiber.await(fiber), timeout)).pipe(
        Effect.onInterrupt(() => Effect.sync(() => fiber.interruptUnsafe())),
      );
      if (Option.isNone(ended)) {
        fiber.interruptUnsafe();
        return { _tag: "TimedOut", after: timeout } as const;
      }
      const exit = ended.value;
      if (Exit.isFailure(exit)) return { _tag: "Failed", cause: exit.cause } as const;
      return Result.isSuccess(exit.value)
        ? ({ _tag: "Returned", value: exit.value.success } as const)
        : ({ _tag: "Mismatched", issue: exit.value.failure } as const);
    }),
  );

export const why = (ran: Unreturned) =>
  ran._tag === "Failed"
    ? "failed; the details are in pico's log"
    : ran._tag === "TimedOut"
      ? `ran longer than ${Duration.format(ran.after)}`
      : `returned a value that does not match the hook's value schema: ${ran.issue}`;

export const causeOf = (ran: Unreturned): Cause.Cause<unknown> =>
  ran._tag === "Failed" ? ran.cause : Cause.fail(`it ${why(ran)}`);

const skipped = (registration: Registration, ran: Unreturned) =>
  Effect.logWarning(
    `the ${registration.hook} handler of ${registration.owner} failed; the hook goes on without it`,
    causeOf(ran),
  ).pipe(Effect.annotateLogs({ plugin: registration.owner }));

export const runHook = <A, F extends OnFailure>(
  run: HookRun<A, F>,
  handlers: ReadonlyArray<Registration>,
  value: A,
): Effect.Effect<A, BrokenBy<F>> =>
  Effect.gen(function* () {
    let folded = value;
    for (const registration of handlers) {
      const ran = yield* runHandler(run, registration, folded);
      if (ran._tag === "Returned") {
        folded = ran.value;
        if (run.until?.(folded) === true) break;
      } else if (run.onFailure === "skip") yield* skipped(registration, ran);
      // Comparing run.onFailure narrows the value, not F, which BrokenBy<F> reads.
      else return yield* Effect.fail({ registration, ran } as BrokenBy<F>);
    }
    return folded;
  });
