import * as EffectContext from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type { AnyAction, CallableAction, InputOf, OutputOf } from "./action.ts";
import type { ActionFailed, CallOptions } from "./call.ts";
import type { SessionId } from "./ids.ts";

type CallArgs<D extends AnyAction> = true extends D["session"]
  ? [options: CallOptions & { readonly session: SessionId }]
  : [options?: CallOptions & { readonly session?: SessionId }];

type CallAction<D extends AnyAction> = (
  input: InputOf<D>,
  ...options: CallArgs<D>
) => Effect.Effect<OutputOf<D>, ActionFailed>;

interface ActionsShape {
  readonly call: <D extends CallableAction>(
    action: D,
    input: InputOf<D>,
    ...options: CallArgs<D>
  ) => Effect.Effect<OutputOf<D>, ActionFailed>;
  readonly find: <D extends CallableAction>(
    action: D,
  ) => Effect.Effect<Option.Option<CallAction<D>>>;
}

export class Actions extends EffectContext.Service<Actions, ActionsShape>()(
  "@pico/plugin-api/Actions",
) {
  static override readonly call = <D extends CallableAction>(
    action: D,
    input: InputOf<D>,
    ...options: CallArgs<D>
  ) => Actions.use((actions) => actions.call(action, input, ...options));
  static readonly find = <D extends CallableAction>(action: D) =>
    Actions.use((actions) => actions.find(action));
}
