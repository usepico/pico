import type { ModelRef } from "@usepico/models/api";
import { type ListedModel, type ModelId, sameModel } from "../ready-models.ts";

export const None = "none" as const;
export type None = typeof None;

// What a row stands for: a model, or the empty choice of a menu whose value may be null.
export type Target = ModelId | None;
export type Row = ListedModel | None;

export const isNone = (row: Row): row is None => row === None;

export const targetOf = (row: Row): Target =>
  isNone(row) ? None : { provider: row.provider, model: row.model };

const sameTarget = (a: Target, b: Target) => (a === None || b === None ? a === b : sameModel(a, b));

const matchesQuery = (text: string, query: string) => {
  const words = query.toLowerCase().split(/\s+/u);
  const lower = text.toLowerCase();
  return words.every((word) => lower.includes(word));
};

const matching = (models: ReadonlyArray<ListedModel>, query: string) =>
  models.filter(({ name, model }) => matchesQuery(`${name} ${model}`, query));

// none is the words of the empty choice, or null when the menu has none. The empty choice comes first
// and is found by search like any row.
export const rowsOf = (
  models: ReadonlyArray<ListedModel>,
  none: string | null,
  query: string,
): ReadonlyArray<Row> => [
  ...(none !== null && matchesQuery(none, query) ? [None] : []),
  ...matching(models, query),
];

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
  options: ReadonlyArray<Row>,
  wanted: Target | null,
  current: Target | null,
) => {
  const id = wanted ?? current;
  const at = options.findIndex((each) => id !== null && sameTarget(targetOf(each), id));
  return options[Math.max(0, at)];
};
