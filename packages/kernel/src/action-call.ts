import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as FiberSet from "effect/FiberSet";
import type * as Schema from "effect/Schema";
import { type Call, Decision, KernelApi } from "@pico/kernel-api";
import { type Failure, failure } from "./failure.ts";
import type { Registration } from "./hook-registry.ts";
import { checkedBy } from "./hooks.ts";
import { causeOf, type HookRun, runHandler, type Unreturned } from "./run-hook.ts";

const hook = KernelApi.hooks["action-call"];
const check = checkedBy(hook.value);

const why = (ran: Unreturned) =>
  ran._tag === "Failed"
    ? "failed; the details are in pico's log"
    : ran._tag === "TimedOut"
      ? `ran longer than ${Duration.format(ran.after)}`
      : `returned a value that does not match the hook's value schema: ${ran.issue}`;

const deniedBy = (call: Call, registration: Registration, ran: Unreturned) =>
  Effect.as(
    Effect.logWarning(
      `the ${hook.name} handler of ${registration.owner} failed, so the call ${call.id} of ${call.action} is denied`,
      causeOf(ran),
    ).pipe(Effect.annotateLogs({ plugin: registration.owner })),
    failure(
      "denied",
      `${call.action} did not run, because the ${hook.name} handler of ${registration.owner} ${why(ran)}`,
    ),
  );

export const checkCall = (
  lingering: FiberSet.FiberSet<unknown, unknown>,
  handlers: ReadonlyArray<Registration>,
  call: Call,
  parent: Call | undefined,
  input: Schema.Json,
): Effect.Effect<Schema.Json, Failure> =>
  Effect.gen(function* () {
    const run: HookRun<typeof hook.value.Type> = { lingering, under: parent, check };
    let checked = input;
    for (const registration of handlers) {
      if (registration.owner === call.by) continue;
      const ran = yield* runHandler(run, registration, {
        call,
        decision: Decision.continue(checked),
      });
      if (ran._tag !== "Returned") return yield* Effect.flip(deniedBy(call, registration, ran));
      const { decision } = ran.value;
      if (decision._tag === "Block") return yield* Effect.fail(failure("denied", decision.message));
      checked = decision.input;
    }
    return checked;
  });
