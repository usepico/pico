import * as EffectContext from "effect/Context";
import type * as Effect from "effect/Effect";
import type { HandlerServices } from "./handler-services.ts";

interface LifecycleShape {
  readonly afterStartup: (
    work: Effect.Effect<void, unknown, HandlerServices>,
  ) => Effect.Effect<void>;
}

export class Lifecycle extends EffectContext.Service<Lifecycle, LifecycleShape>()(
  "@pico/plugin-api/Lifecycle",
) {
  static readonly afterStartup = (work: Effect.Effect<void, unknown, HandlerServices>) =>
    Lifecycle.use((lifecycle) => lifecycle.afterStartup(work));
}
