import * as Effect from "effect/Effect";
import type * as FiberSet from "effect/FiberSet";
import type * as Schema from "effect/Schema";
import { type Call, Decision, KernelApi } from "@usepico/kernel-api";
import { type Failure, failure } from "../failure.ts";
import type { Registration } from "./hook-registry.ts";
import { checkedBy } from "./hooks.ts";
import { type Broken, causeOf, runHook, why } from "./run-hook.ts";

const hook = KernelApi.hooks["action-call"];
const checked = checkedBy(hook.value);

const deniedBy = (call: Call, { registration, ran }: Broken) =>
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
  runHook(
    {
      lingering,
      under: parent,
      check: (value) =>
        Effect.map(checked(value), ({ decision }) => ({
          call,
          decision: decision._tag === "Continue" ? Decision.continue(decision.input) : decision,
        })),
      onFailure: hook.onFailure,
      until: ({ decision }) => decision._tag === "Block",
    },
    handlers.filter(({ owner }) => owner !== call.by),
    { call, decision: Decision.continue(input) },
  ).pipe(
    Effect.catch((broken) => Effect.flip(deniedBy(call, broken))),
    Effect.flatMap(({ decision }) =>
      decision._tag === "Block"
        ? Effect.fail(failure("denied", decision.message))
        : Effect.succeed(decision.input),
    ),
  );
