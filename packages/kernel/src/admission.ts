import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { ActionName, type Call, type CallId } from "@pico/kernel-api";
import type { Registered } from "./action-table.ts";
import type { Admitted, CallRegistry } from "./call-registry.ts";
import type { Caller } from "./caller.ts";
import { type Failure, failure, issueOf } from "./failure.ts";

export interface Admission extends Admitted {
  readonly registered: Registered;
  readonly input: unknown;
}

export interface Request {
  readonly name: string;
  readonly input: unknown;
  readonly under: Call | undefined;
  readonly id: CallId | undefined;
  readonly mode: "call" | "subscribe";
}

const isActionName = Schema.is(ActionName);

const wrongMode = (name: string, mode: Request["mode"]) =>
  mode === "call"
    ? `${name} streams its output, so it cannot be called; subscribe to it instead`
    : `${name} does not stream its output, so it cannot be subscribed to; call it instead`;

export const admit = (
  actions: ReadonlyMap<ActionName, Registered>,
  registry: CallRegistry,
  caller: Caller,
  { name, input, under, id, mode }: Request,
): Effect.Effect<Admission, Failure> =>
  Effect.gen(function* () {
    if (!registry.isOpen())
      return yield* Effect.fail(
        failure("interrupted", `${name} did not run, because pico is shutting down`),
      );
    const registered = isActionName(name) ? actions.get(name) : undefined;
    if (registered === undefined)
      return yield* Effect.fail(
        failure("invalid", `action ${name} not found: no plugin that is on defines it`),
      );
    const { action } = registered;
    if (action.stream !== (mode === "subscribe"))
      return yield* Effect.fail(failure("invalid", wrongMode(name, mode)));
    const admitted = registry.admit({
      by: caller.plugin,
      action: action.name,
      plugin: action.plugin,
      under: under ?? caller.current,
      id,
    });
    if (Result.isFailure(admitted)) return yield* Effect.fail(failure("invalid", admitted.failure));
    const decoded = yield* Schema.decodeUnknownEffect(action.input)(input, {
      onExcessProperty: "error",
    }).pipe(
      Effect.mapError((error) =>
        failure("invalid", `invalid input for ${name}: ${issueOf(error)}`),
      ),
      Effect.onError(() => registry.abandon(admitted.success)),
    );
    return { ...admitted.success, registered, input: decoded };
  });
