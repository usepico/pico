import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";
import type { ActionName, AnyAction, Call, HandlerServices } from "@usepico/kernel-api";

export interface Handler {
  readonly run: (
    input: unknown,
    call: Call,
  ) =>
    | Effect.Effect<unknown, unknown, HandlerServices>
    | Stream.Stream<unknown, unknown, HandlerServices>;
  readonly timeout?: (input: unknown) => Duration.Duration;
}

export interface Registered {
  readonly action: AnyAction;
  readonly handler: Handler;
  readonly services: (call: Call) => Context.Context<HandlerServices>;
}

export class ActionTable extends Context.Service<
  ActionTable,
  ReadonlyMap<ActionName, Registered>
>()("@usepico/kernel/ActionTable") {}

export const actionTable = (actions: ActionTable["Service"]): Context.Context<ActionTable> =>
  Context.make(ActionTable, actions);

export const handlersOf = (
  actions: { readonly [key: string]: AnyAction },
  result: unknown,
): ReadonlyArray<readonly [AnyAction, Handler]> => {
  // Plugin.define types a setup's result as one handler per action key.
  const handlers = result as { readonly [key: string]: Handler };
  return Object.entries(actions).map(
    ([key, action]) => [action, handlers[key] as Handler] as const,
  );
};
