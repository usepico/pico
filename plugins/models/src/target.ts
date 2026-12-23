import * as Result from "effect/Result";
import type { ActionName } from "@usepico/kernel-api";
import type { ModelRef } from "./model.ts";
import type { ListedModel, Provider } from "./provider.ts";

interface Target {
  readonly reply: ActionName;
  readonly contextWindow: number | null;
}

export const sharedText = (name: string, registered: ReadonlyArray<Provider>) =>
  `the provider ${name} is registered ${registered.length} times, by ${registered.map(({ reply }) => reply).join(" and ")}, so pico/models calls none of them; turn off all but one of these plugins`;

export const listedOf = (
  registered: ReadonlyArray<Provider>,
  readyOnly: boolean,
): ReadonlyArray<ListedModel> =>
  registered.length === 1
    ? registered
        .filter(({ ready }) => ready || !readyOnly)
        .flatMap(({ provider, models }) => models.map((model) => ({ ...model, provider })))
    : [];

export const targetOf = (
  registered: ReadonlyArray<Provider>,
  { provider, model, effort }: ModelRef,
): Result.Result<Target, string> => {
  const [only, another] = registered;
  if (only === undefined)
    return Result.fail(`provider ${provider} not found: no plugin that is on registers it`);
  if (another !== undefined) return Result.fail(sharedText(provider, registered));
  const name = `${provider}/${model}`;
  const found = only.models.find((each) => each.model === model);
  if (found === undefined)
    return Result.fail(`model ${name} not found: the provider ${provider} does not list it`);
  if (effort !== undefined && !found.efforts.includes(effort))
    return Result.fail(
      found.efforts.length === 0
        ? `${name} takes no effort; write it without #${effort}`
        : `effort ${effort} is not supported by ${name}; supported efforts: ${found.efforts.join(", ")}`,
    );
  return Result.succeed({ reply: only.reply, contextWindow: found.contextWindow });
};
