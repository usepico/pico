import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  ActionFailed,
  type ActionName,
  Actions,
  type AnyAction,
  type Call,
  type Caller,
  type CallOptions,
  PluginId,
  type SessionId,
} from "@pico/plugin-api";
import type { NextCall } from "./call-chain.ts";
import { type Code, invoke, type Registered } from "./invoke.ts";
import type { Startup } from "./startup.ts";

export class UndeclaredDependency extends Schema.TaggedError<
  UndeclaredDependency,
  { readonly brand: unique symbol }
>()("UndeclaredDependency", { caller: PluginId, target: PluginId }) {
  override get message() {
    return `${this.caller} called an action of ${this.target}, which is in neither its requires nor its optional`;
  }
}

export interface ActionsState {
  readonly registry: ReadonlyMap<ActionName, Registered>;
  readonly loaded: ReadonlySet<PluginId>;
  readonly startup: Startup;
  readonly next: NextCall;
}

type Options = (CallOptions & { readonly session?: SessionId }) | undefined;

const failed = (code: Code, message: string) =>
  new ActionFailed({ message: code === "failed" ? message : `${code}: ${message}` });

export const actionsFor = (
  caller: PluginId,
  declared: ReadonlySet<PluginId>,
  state: ActionsState,
): Context.Context<Actions> => {
  const by: Caller = { _tag: "Plugin", id: caller };
  const declare = (action: AnyAction) =>
    declared.has(action.plugin)
      ? Effect.void
      : Effect.die(new UndeclaredDependency({ caller, target: action.plugin }));
  const run = (action: AnyAction, input: unknown, options: Options) =>
    Effect.gen(function* () {
      const handlers = yield* state.startup.started(caller, action.name);
      const entry = state.registry.get(action.name);
      if (entry === undefined)
        return yield* failed(
          "invalid",
          `${action.plugin} is not loaded, so ${action.name} cannot run`,
        );
      const encoded = yield* Effect.result(Schema.encodeUnknownEffect(action.input)(input));
      if (Result.isFailure(encoded))
        return yield* failed(
          "invalid",
          `${action.name} rejects its input: ${encoded.failure.message}`,
        );
      const link = yield* state.next(by);
      const call: Call = {
        id: link.id,
        action: action.name,
        session: options?.session,
        by,
        root: link.root,
        ...(link.parent === undefined ? {} : { parent: link.parent.id }),
      };
      const outcome = yield* invoke(entry, handlers, {
        call,
        link,
        input: encoded.success,
        options,
      });
      if (outcome._tag === "Failure") return yield* failed(outcome.code, outcome.message);
      return outcome.output;
    });
  const call = <D extends AnyAction>(action: D, input: D["input"]["Type"], options: Options) =>
    declare(action).pipe(
      Effect.andThen(run(action, input, options)),
      Effect.flatMap((output) =>
        Schema.decodeEffect(action.output)(output).pipe(
          Effect.mapError((error) =>
            failed("failed", `${action.name} returned output its schema rejects: ${error.message}`),
          ),
        ),
      ),
    );
  return Context.make(
    Actions,
    Actions.of({
      call: (action, input, ...options) => call(action, input, options[0]),
      find: (action) =>
        Effect.as(
          declare(action),
          state.loaded.has(action.plugin)
            ? Option.some((input, ...options) => call(action, input, options[0]))
            : Option.none(),
        ),
    }),
  );
};
