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
import { linked, type NextCall } from "./call-chain.ts";
import { type Code, failure, invoke, type Registered } from "./invoke.ts";
import type { PluginStatus } from "./plugin-statuses.ts";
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
  readonly owners: ReadonlyMap<ActionName, PluginId>;
  readonly statuses: ReadonlyMap<PluginId, PluginStatus>;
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
      const link = yield* state.next(by);
      const call: Call = {
        id: link.id,
        action: action.name,
        session: options?.session,
        by,
        root: link.root,
        ...(link.parent === undefined ? {} : { parent: link.parent.id }),
      };
      return yield* linked(
        link,
        action.name,
        Effect.gen(function* () {
          const handlers = yield* state.startup.started(caller, action.name);
          const entry = state.registry.get(action.name);
          if (entry === undefined || entry.action.plugin !== action.plugin)
            return failure(
              "invalid",
              `${action.plugin} is not loaded, so ${action.name} cannot run`,
            );
          const encoded = yield* Effect.result(
            Schema.encodeUnknownEffect(action.input)(input, {
              disableChecks: true,
              onExcessProperty: "error",
            }),
          );
          if (Result.isFailure(encoded))
            return failure(
              "invalid",
              `${action.name} rejects its input: ${encoded.failure.message}`,
            );
          return yield* invoke(entry, handlers, { call, link, input: encoded.success, options });
        }),
      );
    });
  const call = <D extends AnyAction>(action: D, input: D["input"]["Type"], options: Options) =>
    declare(action).pipe(
      Effect.andThen(run(action, input, options)),
      Effect.flatMap((outcome) =>
        outcome._tag === "Failure"
          ? Effect.fail(failed(outcome.code, outcome.message))
          : Effect.orDie(Schema.decodeEffect(action.output)(outcome.output)),
      ),
    );
  return Context.make(
    Actions,
    Actions.of({
      call: (action, input, ...options) => call(action, input, options[0]),
      find: (action) =>
        Effect.map(declare(action), () =>
          state.owners.get(action.name) === action.plugin &&
          state.statuses.get(action.plugin)?._tag !== "Off"
            ? Option.some((input, ...options) => call(action, input, options[0]))
            : Option.none(),
        ),
    }),
  );
};
