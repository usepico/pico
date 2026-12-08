import * as EffectContext from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type { CallableAction, InputOf, OutputOf, StreamAction } from "./action.ts";
import type { ActionFailed, CallOptions } from "./call.ts";
import type { Uses } from "./uses.ts";

type CallAction<D extends CallableAction> = (
  input: InputOf<D>,
  options?: CallOptions,
) => Effect.Effect<OutputOf<D>, ActionFailed>;

interface ActionsShape {
  readonly call: <D extends CallableAction>(
    action: D,
    input: InputOf<D>,
    options?: CallOptions,
  ) => Effect.Effect<OutputOf<D>, ActionFailed>;
  readonly find: <D extends CallableAction>(
    action: D,
  ) => Effect.Effect<Option.Option<CallAction<D>>>;
  readonly subscribe: <D extends StreamAction>(
    action: D,
    input: InputOf<D>,
  ) => Stream.Stream<OutputOf<D>, ActionFailed>;
}

export class Actions extends EffectContext.Service<Actions, ActionsShape>()(
  "@pico/kernel-api/Actions",
) {
  static override readonly call = <D extends CallableAction>(
    action: D,
    input: InputOf<D>,
    options?: CallOptions,
  ): Effect.Effect<OutputOf<D>, ActionFailed, Actions | Uses<D["plugin"]>> =>
    Actions.use((actions) => actions.call(action, input, options));
  static readonly find = <D extends CallableAction>(action: D) =>
    Actions.use((actions) => actions.find(action));
  static readonly subscribe = <D extends StreamAction>(
    action: D,
    input: InputOf<D>,
  ): Stream.Stream<OutputOf<D>, ActionFailed, Actions | Uses<D["plugin"]>> =>
    Stream.unwrap(Actions.useSync((actions) => actions.subscribe(action, input)));
}
