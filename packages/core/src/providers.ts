import * as Cause from "effect/Cause";
import * as EffectContext from "effect/Context";
import * as Effect from "effect/Effect";
import {
  type Context,
  type HandlerServices,
  type ModelRef,
  type PluginId,
  type Provider,
  type ProviderResult,
  Providers,
} from "@pico/plugin-api";
import { DuplicateProvider, LoadFailed } from "./load-failed.ts";
import { withOwnServices } from "./own-services.ts";

export interface ProviderRegistration {
  readonly owner: PluginId;
  readonly name: string;
  readonly provider: Provider;
  readonly services: EffectContext.Context<HandlerServices>;
}

export const providersFor = (
  owner: PluginId,
  register: (registration: ProviderRegistration) => Effect.Effect<void>,
  services: () => EffectContext.Context<HandlerServices>,
): EffectContext.Context<Providers> =>
  EffectContext.make(
    Providers,
    Providers.of({
      register: (name, provider) => register({ owner, name, provider, services: services() }),
    }),
  );

export const providersByName = (
  registrations: ReadonlyArray<ProviderRegistration>,
): Effect.Effect<ReadonlyMap<string, ProviderRegistration>, LoadFailed> =>
  Effect.gen(function* () {
    const byName = new Map<string, ProviderRegistration>();
    for (const registration of registrations) {
      const first = byName.get(registration.name);
      if (first !== undefined)
        return yield* new LoadFailed({
          reason: new DuplicateProvider({
            provider: registration.name,
            plugins: [first.owner, registration.owner],
          }),
        });
      byName.set(registration.name, registration);
    }
    return byName;
  });

export const callProvider = (
  registration: ProviderRegistration,
  context: Context & { readonly model: ModelRef },
): Effect.Effect<ProviderResult> =>
  Effect.suspend(() => registration.provider.call(context)).pipe(
    withOwnServices(registration.services),
    Effect.catchCause((cause) => {
      const defect = Cause.squash(cause);
      return Effect.logError(`the provider ${registration.name} returned no result`, cause).pipe(
        Effect.annotateLogs({ plugin: registration.owner }),
        Effect.as({
          _tag: "Error",
          error: {
            _tag: "Rejected",
            message: Cause.hasInterruptsOnly(cause)
              ? `the provider ${registration.name} was interrupted`
              : defect instanceof Error
                ? defect.message
                : String(defect),
          },
        } satisfies ProviderResult),
      );
    }),
  );
