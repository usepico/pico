import type { ModelRef } from "@usepico/models/api";
import { type ListedModel, type ModelId, sameModel } from "../ready-models.ts";

// The empty choice of a menu whose value may be null stands in the list as a model with no provider and
// no id, which no real model has, so that rows, search and the active row treat it as any other.
export const noneId: ModelId = { provider: "", model: "" };

export const noneRow = (name: string): ListedModel => ({
  ...noneId,
  name,
  contextWindow: null,
  efforts: [],
});

export const isNone = (id: ModelId) => sameModel(id, noneId);

export const matching = (models: ReadonlyArray<ListedModel>, query: string) => {
  const words = query.toLowerCase().split(/\s+/u);
  return models.filter(({ name, model }) => {
    const text = `${name} ${model}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
};

export const byProvider = (models: ReadonlyArray<ListedModel>) => {
  const groups = new Map<string, Array<ListedModel>>();
  for (const each of models) {
    const group = groups.get(each.provider);
    if (group === undefined) groups.set(each.provider, [each]);
    else group.push(each);
  }
  return [...groups];
};

export const namesakes = (models: ReadonlyArray<ListedModel>): ReadonlySet<ListedModel> =>
  new Set(
    [...Map.groupBy(models, ({ provider, name }) => `${provider}\n${name}`).values()]
      .filter((same) => same.length > 1)
      .flat(),
  );

// The effort a pick of the model switches to: the one set for it in the open picker, else the
// session's. Undefined while the model takes neither. current is null while the session has no model.
export const levelOf = (
  { efforts, ...id }: ListedModel,
  levels: ReadonlyArray<ModelRef>,
  current: ModelRef | null,
) =>
  [levels.findLast((each) => sameModel(each, id))?.effort, current?.effort].find(
    (effort) => effort !== undefined && efforts.includes(effort),
  );

export const levelAfter = (
  { efforts }: ListedModel,
  level: string | undefined,
  by: 1 | -1,
): string | undefined => {
  if (level === undefined) return efforts.at(by === 1 ? 0 : -1);
  return efforts[Math.max(0, Math.min(efforts.length - 1, efforts.indexOf(level) + by))];
};

export const optionAt = (
  options: ReadonlyArray<ListedModel>,
  wanted: ModelId | null,
  current: ModelId | null,
) => {
  const id = wanted ?? current;
  const at = options.findIndex((each) => id !== null && sameModel(each, id));
  return options[Math.max(0, at)];
};
