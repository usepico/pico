import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { ActionName, AnyAction, Call, Hooks, PluginData } from "@pico/kernel-api";

export interface Handler {
  readonly run: (input: unknown, call: Call) => unknown;
  readonly timeout?: (input: unknown) => Duration.Duration;
}

export interface Registered {
  readonly action: AnyAction;
  readonly handler: Handler;
  readonly services: Context.Context<PluginData | Hooks>;
}

export class ActionTable extends Context.Service<
  ActionTable,
  ReadonlyMap<ActionName, Registered>
>()("@pico/kernel/ActionTable") {}

export const actionTable = (actions: ActionTable["Service"]): Context.Context<ActionTable> =>
  Context.make(ActionTable, actions);

const HandlerSchema = Schema.Struct({
  run: Schema.declare((run): run is Handler["run"] => typeof run === "function", {
    expected: "a function",
  }),
  timeout: Schema.optionalKey(
    Schema.declare(
      (timeout): timeout is NonNullable<Handler["timeout"]> => typeof timeout === "function",
      { expected: "a function" },
    ),
  ),
});

export const handlersOf = (
  actions: { readonly [key: string]: AnyAction },
  result: unknown,
): Result.Result<ReadonlyArray<readonly [AnyAction, Handler]>, string> => {
  const keys = Object.keys(actions);
  if (keys.length === 0) return Result.succeed([]);
  const handlers = Schema.decodeUnknownResult(
    Schema.Struct(Object.fromEntries(keys.map((key) => [key, HandlerSchema]))),
  )(result, { onExcessProperty: "error" });
  if (Result.isFailure(handlers))
    return Result.fail(
      `the handlers it returned do not match its actions: ${handlers.failure.message}`,
    );
  return Result.succeed(
    Object.entries(actions).flatMap(([key, action]) => {
      const handler = handlers.success[key];
      return handler === undefined ? [] : [[action, handler] as const];
    }),
  );
};
