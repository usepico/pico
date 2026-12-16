import * as EffectContext from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";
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
  ) => Effect.Effect<OutputOf<D>, ActionFailed, Uses<D["plugin"]>>;
  readonly find: <D extends CallableAction>(
    action: D,
  ) => Effect.Effect<Option.Option<CallAction<D>>>;
  readonly subscribe: <D extends StreamAction>(
    action: D,
    input: InputOf<D>,
  ) => Effect.Effect<
    Stream.Stream<OutputOf<D>, ActionFailed>,
    ActionFailed,
    Uses<D["plugin"]> | Scope.Scope
  >;
}

export class Actions extends EffectContext.Service<Actions, ActionsShape>()(
  "@usepico/kernel-api/Actions",
) {
  static override readonly call = <D extends CallableAction>(
    action: D,
    input: InputOf<D>,
    options?: CallOptions,
  ) => Actions.use((actions) => actions.call(action, input, options));
  static readonly find = <D extends CallableAction>(action: D) =>
    Actions.use((actions) => actions.find(action));
  static readonly subscribe = <D extends StreamAction>(action: D, input: InputOf<D>) =>
    Actions.use((actions) => actions.subscribe(action, input));
}
