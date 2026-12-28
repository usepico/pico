import type { ModelRef } from "@usepico/models/api";
import { type ListedModel, sameModel } from "../ready-models.ts";
import { isNone, levelAfter, levelOf, rowsOf, targetOf, type Target, None } from "./choices.ts";
import { idOf, type Open, type OpenPicker } from "./open-picker.ts";

export const freshMenu: Open = { query: "", active: null, levels: [], asking: null, moves: 0 };

export const listed = ({ open, active }: OpenPicker): Open =>
  active === undefined ? open : { ...open, active: targetOf(active), moves: open.moves + 1 };

export const searched = ({ open, models, none }: OpenPicker, query: string): Open => {
  const [first] = rowsOf(models, none, query);
  return {
    ...open,
    query,
    active: first === undefined ? null : targetOf(first),
    asking: null,
    moves: open.moves + 1,
  };
};

export const moved = ({ open, options, active }: OpenPicker, by: 1 | -1): Open => {
  if (active === undefined) return open;
  const next = options.at((options.indexOf(active) + by) % options.length) ?? active;
  return { ...open, active: targetOf(next), asking: null, moves: open.moves + 1 };
};

export const leveled = ({ open, current, active }: OpenPicker, by: 1 | -1): Open => {
  if (active === undefined || isNone(active)) return open;
  const effort = levelAfter(active, levelOf(active, open.levels, current), by);
  return effort === undefined
    ? open
    : { ...open, levels: [...open.levels, { ...idOf(active), effort }] };
};

export const pointed = (open: Open, model: Target): Open => ({ ...open, active: model });

export const chosen = (
  { open, current, options }: OpenPicker,
  model: Target | null,
): { readonly open: Open } | { readonly pick: ModelRef } | undefined => {
  const row = options.find(
    (each): each is ListedModel =>
      !isNone(each) && model !== null && model !== None && sameModel(each, model),
  );
  if (row === undefined) return undefined;
  const id = idOf(row);
  const effort = levelOf(row, open.levels, current);
  if (row.efforts.length > 0 && effort === undefined)
    return { open: { ...open, active: id, asking: id } };
  return { pick: { ...id, ...(effort !== undefined && { effort }) } };
};
