import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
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

const handlerFields: ReadonlyArray<PropertyKey> = ["run", "timeout"];

const pathOf = (path: ReadonlyArray<PropertyKey>) =>
  path.map((key) => `[${typeof key === "string" ? JSON.stringify(key) : String(key)}]`).join("");

const excessKey = (value: unknown, allowed: ReadonlyArray<PropertyKey>) =>
  typeof value === "object" && value !== null
    ? Reflect.ownKeys(value).find((key) => !allowed.includes(key))
    : undefined;

const excessPath = (
  keys: ReadonlyArray<string>,
  result: unknown,
): ReadonlyArray<PropertyKey> | undefined => {
  const extra = excessKey(result, keys);
  if (extra !== undefined) return [extra];
  if (typeof result !== "object" || result === null) return undefined;
  for (const key of keys) {
    const field = excessKey(Reflect.get(result, key), handlerFields);
    if (field !== undefined) return [key, field];
  }
  return undefined;
};

const unreadable = (error: unknown) =>
  `the handlers it returned could not be read: ${error instanceof Error ? error.message : String(error)}`;

const read = (
  actions: { readonly [key: string]: AnyAction },
  keys: ReadonlyArray<string>,
  result: unknown,
): Result.Result<ReadonlyArray<readonly [AnyAction, Handler]>, string> => {
  const excess = excessPath(keys, result);
  if (excess !== undefined)
    return Result.fail(
      `the handlers it returned do not match its actions: Expected no excess property\n  at ${pathOf(excess)}`,
    );
  const handlers = Schema.decodeUnknownExit(
    Schema.Struct(Object.fromEntries(keys.map((key) => [key, HandlerSchema]))),
  )(result);
  if (Exit.isFailure(handlers)) {
    const error = Cause.findErrorOption(handlers.cause);
    return Result.fail(
      Option.isSome(error)
        ? `the handlers it returned do not match its actions: ${error.value.message}`
        : unreadable(Cause.squash(handlers.cause)),
    );
  }
  return Result.succeed(
    Object.entries(actions).flatMap(([key, action]) => {
      const handler = handlers.value[key];
      return handler === undefined ? [] : [[action, handler] as const];
    }),
  );
};

export const handlersOf = (
  actions: { readonly [key: string]: AnyAction },
  result: unknown,
): Result.Result<ReadonlyArray<readonly [AnyAction, Handler]>, string> => {
  const keys = Object.keys(actions);
  if (keys.length === 0) return Result.succeed([]);
  return Result.flatMap(
    Result.try({
      try: () => read(actions, keys, result),
      catch: unreadable,
    }),
    (handlers) => handlers,
  );
};
