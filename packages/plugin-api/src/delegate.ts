import * as EffectContext from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type { CallOptions, Outcome } from "./call.ts";

interface DelegateShape {
  readonly call: (
    action: string,
    input: Schema.Json,
    options?: CallOptions,
  ) => Effect.Effect<{ readonly outcome: Outcome; readonly text: string }>;
}

export class Delegate extends EffectContext.Service<Delegate, DelegateShape>()(
  "@pico/plugin-api/Delegate",
) {
  static override readonly call = (...args: Parameters<DelegateShape["call"]>) =>
    Delegate.use((delegate) => delegate.call(...args));
}
