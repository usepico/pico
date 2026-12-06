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
import { defectMessage } from "./defect-message.ts";
import { type Conflict, firstClaim, othersIn, type Yields } from "./conflict.ts";
import { logFailure } from "./log-failure.ts";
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

const duplicateProvider = (provider: string, owners: ReadonlyArray<PluginId>): Conflict => ({
  _tag: "Claim",
  plugins: owners,
  reason: (plugin) => ({ _tag: "DuplicateProvider", provider, plugins: othersIn(owners, plugin) }),
  defect: ([first, second]) =>
    `the provider ${provider} is registered by both ${first} and ${second}`,
});

export const providersByName = (
  registrations: ReadonlyArray<ProviderRegistration>,
  yields: Yields,
): Effect.Effect<ReadonlyMap<string, ProviderRegistration>, Conflict> => {
  const claim = firstClaim(
    registrations.map(({ name, owner }) => [name, owner] as const),
    yields,
    duplicateProvider,
  );
  return claim === undefined
    ? Effect.succeed(
        new Map(registrations.map((registration) => [registration.name, registration])),
      )
    : Effect.fail(claim);
};

export const callProvider = (
  registration: ProviderRegistration,
  context: Context & { readonly model: ModelRef },
): Effect.Effect<ProviderResult> =>
  Effect.suspend(() => registration.provider.call(context)).pipe(
    withOwnServices(registration.services),
    Effect.catchCause((cause) => {
      const message = Cause.hasInterruptsOnly(cause)
        ? `the provider ${registration.name} was interrupted`
        : defectMessage(Cause.squash(cause));
      return logFailure(
        `the provider ${registration.name} returned no result`,
        cause,
        message,
      ).pipe(
        Effect.annotateLogs({ plugin: registration.owner }),
        Effect.as({ _tag: "Error", error: { _tag: "Rejected", message } } satisfies ProviderResult),
      );
    }),
  );
