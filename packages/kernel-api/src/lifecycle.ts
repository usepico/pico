import * as EffectContext from "effect/Context";
import type * as Effect from "effect/Effect";
import type { HandlerServices } from "./handler-services.ts";
import type { Uses } from "./uses.ts";

type WorkNeeds = HandlerServices | Uses<string>;

interface LifecycleShape {
  readonly afterStartup: <R extends WorkNeeds>(
    work: Effect.Effect<void, unknown, R>,
  ) => Effect.Effect<void, never, Exclude<R, HandlerServices>>;
}

export class Lifecycle extends EffectContext.Service<Lifecycle, LifecycleShape>()(
  "@pico/kernel-api/Lifecycle",
) {
  static readonly afterStartup = <R extends WorkNeeds>(work: Effect.Effect<void, unknown, R>) =>
    Lifecycle.use((lifecycle) => lifecycle.afterStartup(work));
}
