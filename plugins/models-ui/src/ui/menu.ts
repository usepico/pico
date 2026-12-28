import type { ModelRef } from "@usepico/models/api";
import { type ModelId, sameModel } from "../ready-models.ts";
import { isNone, levelAfter, levelOf, matching } from "./choices.ts";
import { idOf, type Open, type OpenPicker } from "./open-picker.ts";

export const freshMenu: Open = { query: "", active: null, levels: [], asking: null, moves: 0 };

// What the model list changing does to an open menu: the active row is kept in view.
export const listed = ({ open, active }: OpenPicker): Open =>
  active === undefined ? open : { ...open, active: idOf(active), moves: open.moves + 1 };

export const searched = ({ open, models }: OpenPicker, query: string): Open => {
  const [first] = matching(models, query);
  return {
    ...open,
    query,
    active: first === undefined ? null : idOf(first),
    asking: null,
    moves: open.moves + 1,
  };
};

export const moved = ({ open, options, active }: OpenPicker, by: 1 | -1): Open => {
  if (active === undefined) return open;
  const next = options.at((options.indexOf(active) + by) % options.length) ?? active;
  return { ...open, active: idOf(next), asking: null, moves: open.moves + 1 };
};

export const leveled = ({ open, current, active }: OpenPicker, by: 1 | -1): Open => {
  if (active === undefined) return open;
  const effort = levelAfter(active, levelOf(active, open.levels, current), by);
  return effort === undefined
    ? open
    : { ...open, levels: [...open.levels, { ...idOf(active), effort }] };
};

export const pointed = (open: Open, model: ModelId): Open => ({ ...open, active: model });

// What choosing a row does: ask for its effort first when it has efforts and none is set, else pick it.
// A pick is null for the empty choice.
export const chosen = (
  { open, current, options }: OpenPicker,
  model: ModelId | null,
): { readonly open: Open } | { readonly pick: ModelRef | null } | undefined => {
  const row = options.find((each) => model !== null && sameModel(each, model));
  if (row === undefined) return undefined;
  const id = idOf(row);
  if (isNone(id)) return { pick: null };
  const effort = levelOf(row, open.levels, current);
  if (row.efforts.length > 0 && effort === undefined)
    return { open: { ...open, active: id, asking: id } };
  return { pick: { ...id, ...(effort !== undefined && { effort }) } };
};
