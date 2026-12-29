import { getSupportedEfforts } from "@oh-my-pi/pi-catalog/model-thinking";
import {
  getBundledModel,
  getBundledModels,
  getBundledProviders,
} from "@oh-my-pi/pi-catalog/models";
import type { Api, Model } from "@oh-my-pi/pi-catalog/types";
import type { ModelRef, Provider } from "@usepico/models/api";
import { PiProvidersApi } from "../api.ts";
import { unsupportedBecause } from "./unsupported.ts";

export type CatalogModel = Model<Api>;

// getBundledModel types a missing id as a Model.
const lookup = (provider: string, id: string): CatalogModel | undefined =>
  getBundledModel(provider, id) ?? undefined;

export const catalogModel = (ref: ModelRef): CatalogModel | string => {
  const name = `${ref.provider}/${ref.model}`;
  const found = lookup(ref.provider, ref.model);
  if (found === undefined) return `the model catalog has no ${name}`;
  const unsupported = unsupportedBecause(found);
  return unsupported === undefined
    ? found
    : `pico/pi-providers does not support ${name}: ${unsupported}`;
};

export const providers: ReadonlyArray<Omit<Provider, "ready">> = getBundledProviders()
  .map((provider) => ({
    provider,
    reply: PiProvidersApi.actions.reply.name,
    models: getBundledModels(provider)
      .filter((model) => unsupportedBecause(model) === undefined)
      .map((model) => ({
        model: model.id,
        name: model.name,
        contextWindow: model.contextWindow,
        efforts: getSupportedEfforts(model),
      })),
  }))
  .filter(({ models }) => models.length > 0);
