import * as EffectContext from "effect/Context";
import type * as Effect from "effect/Effect";
import type { Context } from "./context.ts";
import type { ModelResult } from "./entry.ts";
import type { HandlerServices } from "./handler-services.ts";
import type { ModelRef } from "./model.ts";

type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export type ProviderResult = Without<ModelResult, "model" | "seen">;

export interface Provider {
  readonly call: (
    context: Context & { readonly model: ModelRef },
  ) => Effect.Effect<ProviderResult, never, HandlerServices>;
}

interface ProvidersShape {
  readonly register: (name: string, provider: Provider) => Effect.Effect<void>;
}

export class Providers extends EffectContext.Service<Providers, ProvidersShape>()(
  "@pico/plugin-api/Providers",
) {
  static readonly register = (...args: Parameters<ProvidersShape["register"]>) =>
    Providers.use((providers) => providers.register(...args));
}
