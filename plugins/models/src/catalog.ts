import { getSupportedEfforts } from "@oh-my-pi/pi-catalog/model-thinking";
import {
  getBundledModel,
  getBundledModels,
  getBundledProviders,
} from "@oh-my-pi/pi-catalog/models";
import type { Api, Model } from "@oh-my-pi/pi-catalog/types";
import type { ModelRef } from "@pico/plugin-api";
import { unsupportedBecause } from "./unsupported.ts";

export type CatalogModel = Model<Api>;

export const catalogProviders = (): ReadonlyArray<string> =>
  getBundledProviders().filter((provider) =>
    getBundledModels(provider).some((model) => unsupportedBecause(model) === undefined),
  );

export const modelText = ({ provider, model, effort }: ModelRef): string =>
  `${provider}/${model}${effort === undefined ? "" : `#${effort}`}`;

// getBundledModel types a missing id as a Model.
const lookup = (provider: string, id: string): CatalogModel | undefined =>
  getBundledModel(provider, id) ?? undefined;

export const catalogModel = (ref: ModelRef): CatalogModel | string => {
  const name = `${ref.provider}/${ref.model}`;
  if (!getBundledProviders().includes(ref.provider))
    return `the model catalog has no provider ${ref.provider}`;
  const found = lookup(ref.provider, ref.model);
  if (found === undefined) return `the model catalog has no ${name}`;
  const unsupported = unsupportedBecause(found);
  if (unsupported !== undefined) return `pico/models does not support ${name}: ${unsupported}`;
  if (ref.effort === undefined) return found;
  const efforts = getSupportedEfforts(found);
  if (efforts.length === 0) return `${name} takes no effort; write it without #${ref.effort}`;
  return efforts.some((each) => each === ref.effort)
    ? found
    : `effort ${ref.effort} is not supported by ${name}; supported efforts: ${efforts.join(", ")}`;
};
