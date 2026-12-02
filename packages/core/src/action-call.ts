import type * as Cause from "effect/Cause";
import type * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import {
  type ActionCallHandler,
  type AnyAction,
  type Call,
  type CallFacts,
  Decision,
  type HandlerOptions,
  type HandlerServices,
  type PluginId,
  type Rule,
} from "@pico/plugin-api";
import { hookTimeout } from "./hook-timeout.ts";
import { withOwnServices } from "./own-services.ts";
import { matches } from "./rule-match.ts";

export interface Registration {
  readonly owner: PluginId;
  readonly rule: Rule;
  readonly handler: ActionCallHandler;
  readonly options: HandlerOptions;
  readonly services: Context.Context<HandlerServices>;
}

const factsOf = (call: Call, action: AnyAction, input: Schema.Json): CallFacts => ({
  action: call.action,
  plugin: action.plugin,
  kind: action.kind,
  by: call.by,
  root: call.root,
  ...(call.parent === undefined ? {} : { parent: call.parent }),
  ...(call.session === undefined ? {} : { session: call.session }),
  input,
});

const ask = (
  registration: Registration,
  call: Call,
  action: AnyAction,
  input: Schema.Json,
): Effect.Effect<Decision> => {
  const skip = (cause: Cause.Cause<unknown>) =>
    Effect.logWarning(
      `an action.call handler of ${registration.owner} failed, so ${call.action} continues`,
      cause,
    ).pipe(
      Effect.annotateLogs({ plugin: registration.owner, call: call.id }),
      Effect.as(Decision.continue(input)),
    );
  const timeout = registration.options.timeout ?? hookTimeout;
  return Effect.sync(() => matches(registration.rule, factsOf(call, action, input))).pipe(
    Effect.flatMap((matched) =>
      matched
        ? registration.handler(call, input).pipe(
            withOwnServices(registration.services),
            Effect.timeoutOrElse({
              duration: timeout,
              orElse: () => Effect.fail(`it ran longer than ${Duration.format(timeout)}`),
            }),
          )
        : Effect.succeed(Decision.continue(input)),
    ),
    Effect.catchCause(skip),
  );
};

export const decide = (
  handlers: ReadonlyArray<Registration>,
  call: Call,
  action: AnyAction,
  input: Schema.Json,
): Effect.Effect<Decision> =>
  Effect.gen(function* () {
    let current = input;
    for (const registration of handlers) {
      if (call.by._tag === "Plugin" && call.by.id === registration.owner) continue;
      const decision = yield* ask(registration, call, action, current);
      if (decision._tag === "Block") return decision;
      current = decision.input;
    }
    return Decision.continue(current);
  });
