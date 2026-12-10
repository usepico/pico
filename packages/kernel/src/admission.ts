import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { ActionName, type Call, type CallId } from "@pico/kernel-api";
import type { Registered } from "./action-table.ts";
import type { Admitted, CallRegistry, Stop } from "./call-registry.ts";
import type { Caller } from "./caller.ts";
import { type Failure, failure, issueOf } from "./failure.ts";

export type CheckCall = (
  call: Call,
  parent: Call | undefined,
  input: Schema.Json,
) => Effect.Effect<Schema.Json, Failure>;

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
const isJson = Schema.is(Schema.Json);

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" &&
  value !== null &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));

const withoutUndefined = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(withoutUndefined)
    : isRecord(value)
      ? Object.fromEntries(
          Object.entries(value).flatMap(([key, field]) =>
            field === undefined ? [] : [[key, withoutUndefined(field)]],
          ),
        )
      : value;

const wrongMode = (name: string, mode: Request["mode"]) =>
  mode === "call"
    ? `${name} streams its output, so it cannot be called; subscribe to it instead`
    : `${name} does not stream its output, so it cannot be subscribed to; call it instead`;

const notRun = (name: string, stop: Stop, parent: CallId | undefined) =>
  failure(
    "interrupted",
    stop === "parent"
      ? `${name} did not run, because the call ${parent} it was made under ended`
      : `${name} did not run, because pico is shutting down`,
  );

export const admit = (
  actions: ReadonlyMap<ActionName, Registered>,
  registry: CallRegistry,
  checkCall: CheckCall,
  caller: Caller,
  { name, input: given, under, id, mode }: Request,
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
    const input = withoutUndefined(given);
    if (!isJson(input))
      return yield* Effect.fail(
        failure(
          "invalid",
          `invalid input for ${name}: it holds a value JSON cannot represent, such as NaN or Infinity`,
        ),
      );
    const admitted = registry.admit({
      by: caller.plugin,
      action: action.name,
      plugin: action.plugin,
      under,
      current: caller.current,
      id,
    });
    if (Result.isFailure(admitted)) return yield* Effect.fail(failure("invalid", admitted.failure));
    const { call, live } = admitted.success;
    const checking = yield* Effect.forkDetach(
      checkCall(call, live.parent?.call, input).pipe(
        Effect.flatMap((checked) =>
          Schema.decodeUnknownEffect(action.input)(checked, { onExcessProperty: "error" }).pipe(
            Effect.mapError((error) =>
              failure("invalid", `invalid input for ${name}: ${issueOf(error)}`),
            ),
          ),
        ),
      ),
    );
    const stopped = Effect.flatMap(registry.whenStopped(admitted.success), (stop) =>
      Effect.fail(notRun(name, stop, call.chain.at(-1)?.id)),
    );
    const balked = Effect.fail(
      failure(
        "interrupted",
        `${name} did not run, because the decoding of its input was interrupted`,
      ),
    );
    const joined = Effect.flatMap(Fiber.await(checking), (exit) =>
      Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause) ? balked : exit,
    );
    const decoded = yield* Effect.interruptible(Effect.raceFirst(joined, stopped)).pipe(
      Effect.onError(() =>
        Effect.andThen(
          Effect.sync(() => checking.interruptUnsafe()),
          registry.abandon(admitted.success),
        ),
      ),
      Effect.catchCauseIf(Cause.hasInterruptsOnly, () =>
        Effect.fail(
          failure("interrupted", `${name} did not run, because its caller was interrupted`),
        ),
      ),
    );
    return { ...admitted.success, registered, input: decoded };
  });
