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

const handlerFields: ReadonlyArray<PropertyKey> = ["run", "timeout"];

const pathOf = (path: ReadonlyArray<PropertyKey>) =>
  path.map((key) => `[${typeof key === "string" ? JSON.stringify(key) : String(key)}]`).join("");

const mismatch = (detail: string) => `the handlers it returned do not match its actions: ${detail}`;

const excess = (path: ReadonlyArray<PropertyKey>) =>
  Result.fail(mismatch(`Expected no excess property\n  at ${pathOf(path)}`));

const isObject = (value: unknown): value is object =>
  (typeof value === "object" && value !== null) || typeof value === "function";

const fieldsOf = (value: object, keys: ReadonlyArray<PropertyKey>) =>
  Object.fromEntries(
    keys.filter((key) => Reflect.has(value, key)).map((key) => [key, Reflect.get(value, key)]),
  );

const snapshot = (keys: ReadonlyArray<string>, result: unknown): Result.Result<unknown, string> => {
  if (!isObject(result)) return Result.succeed(result);
  const extra = Reflect.ownKeys(result).find(
    (key) => typeof key !== "string" || !keys.includes(key),
  );
  if (extra !== undefined) return excess([extra]);
  const handlers = Object.entries(fieldsOf(result, keys));
  for (const [key, handler] of handlers) {
    const field = isObject(handler)
      ? Reflect.ownKeys(handler).find((each) => !handlerFields.includes(each))
      : undefined;
    if (field !== undefined) return excess([key, field]);
  }
  return Result.succeed(
    Object.fromEntries(
      handlers.map(([key, handler]) => [
        key,
        isObject(handler) ? fieldsOf(handler, handlerFields) : handler,
      ]),
    ),
  );
};

const unprintable = "<unprintable value>";

const describe = (thrown: unknown): string => {
  try {
    return String(thrown instanceof Error ? thrown.message : thrown);
  } catch {
    return unprintable;
  }
};

const unreadable = (thrown: unknown) =>
  `the handlers it returned could not be read: ${describe(thrown)}`;

const read = (
  actions: { readonly [key: string]: AnyAction },
  keys: ReadonlyArray<string>,
  result: unknown,
): Result.Result<ReadonlyArray<readonly [AnyAction, Handler]>, string> =>
  Result.flatMap(snapshot(keys, result), (snapshotted) =>
    Result.mapBoth(
      Schema.decodeUnknownResult(
        Schema.Struct(Object.fromEntries(keys.map((key) => [key, HandlerSchema]))),
      )(snapshotted),
      {
        onFailure: (error) => mismatch(error.message),
        onSuccess: (handlers) =>
          Object.entries(actions).flatMap(([key, action]) => {
            const handler = handlers[key];
            return handler === undefined ? [] : [[action, handler] as const];
          }),
      },
    ),
  );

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
