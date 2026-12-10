import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  ActionFailed,
  Actions,
  type AnyAction,
  type CallOptions,
  Denied,
  Invalid,
  type PluginName,
  Timeout,
} from "@pico/kernel-api";
import type { Caller } from "./caller.ts";
import type { Dispatch } from "./dispatch.ts";
import { issueOf } from "./failure.ts";
import { isolated } from "./isolated.ts";

const invalid = (message: string) => new ActionFailed({ reason: new Invalid({ message }) });

const failedFor = {
  failed: (message: string) => ActionFailed.failed(message),
  invalid,
  denied: (message: string) => new ActionFailed({ reason: new Denied({ message }) }),
  timeout: (message: string) => new ActionFailed({ reason: new Timeout({ message }) }),
};

export const actionsFor = (
  caller: Caller,
  requires: ReadonlyArray<PluginName>,
  dispatch: Dispatch,
): Context.Context<Actions> => {
  const required = (action: AnyAction) =>
    action.plugin === caller.plugin || requires.includes(action.plugin)
      ? Effect.void
      : Effect.die(
          new Error(
            `${caller.plugin} called ${action.name}, but ${action.plugin} is not in its requires; add the API of ${action.plugin} to the requires of ${caller.plugin}`,
          ),
        );
  const encoded = (action: AnyAction, input: unknown) =>
    Schema.encodeUnknownEffect(action.input)(input).pipe(
      Effect.mapError((error) => invalid(`invalid input for ${action.name}: ${issueOf(error)}`)),
    );
  const decoded = <A>(
    action: AnyAction & { readonly output: Schema.Codec<A, Schema.Json> },
    output: unknown,
  ) =>
    Schema.decodeUnknownEffect(action.output)(output).pipe(
      Effect.mapError((error) => invalid(`invalid output from ${action.name}: ${issueOf(error)}`)),
    );
  const call = (action: AnyAction, input: unknown, options: CallOptions = {}) =>
    Effect.uninterruptible(
      Effect.gen(function* () {
        const outcome = yield* dispatch.call(
          caller,
          action.name,
          yield* isolated(encoded(action, input)),
          { under: options.under, timeout: options.timeout },
        );
        if (outcome._tag === "Success") return yield* isolated(decoded(action, outcome.output));
        if (outcome.code === "interrupted") return yield* Effect.interrupt;
        return yield* failedFor[outcome.code](outcome.message);
      }),
    );
  return Context.make(
    Actions,
    Actions.of({
      call: (action, input, options) =>
        Effect.andThen(required(action), call(action, input, options)),
      find: (action) =>
        Effect.sync(() =>
          dispatch.isOn(action.plugin)
            ? Option.some((input, options) => call(action, input, options))
            : Option.none(),
        ),
      subscribe: (action, input) =>
        Stream.unwrap(
          Effect.map(Effect.andThen(required(action), encoded(action, input)), (encodedInput) =>
            Stream.mapEffect(dispatch.subscribe(caller, action.name, encodedInput), (item) =>
              decoded(action, item),
            ),
          ),
        ),
    }),
  );
};
