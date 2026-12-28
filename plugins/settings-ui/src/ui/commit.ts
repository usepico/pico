import { Focus } from "./data.ts";
import { restartRecord } from "./model/stored.ts";
import type { Base } from "./state.ts";
import { restartAfter, restartOf } from "./transition/restart.ts";

export const focus = (model: Base, field: string | null) => Focus.make({ root: model.id, field });

// What a page keeps in its record: the changes it holds, and how many of them its bar counts.
export interface Keeping<M, H> {
  readonly held: (model: M) => H;
  readonly count: (model: M) => number;
  // Writes the count, with `held` over what the record holds, or over nothing when it is null.
  readonly keep: (held: H | null, count: number) => void;
}

// Sets the next model, and keeps what it changes in the page's record or in the restart at once, in the update
// that made the change, so that a reload right after an edit finds it, and so that every tab of the window
// shows the same changes. The count follows the bar after every update that moves it, also when only the rows,
// the controls or the link moved it. Held changes are written only when this update changed them, so that an update that
// ran before this tab heard of another tab's changes does not write the old ones back.
export const commit = <M extends Base, S, H>(
  $: { readonly model: M; readonly set: (model: M) => S },
  next: M,
  keeping: Keeping<M, H>,
): S => {
  const { model } = $;
  const held = keeping.held(next);
  const changed = JSON.stringify(held) !== JSON.stringify(keeping.held(model));
  const count = keeping.count(next);
  if (changed || count !== model.counted) keeping.keep(changed ? held : null, count);
  const restart = restartAfter(model, next);
  if (restart !== restartOf(model)) restartRecord.keep({ restart });
  return $.set({ ...next, counted: count });
};

// Sets the model a tab takes over from what another tab kept. It writes nothing, so that the tabs do not answer
// each other's writes.
export const take = <M extends Base, S>(
  $: { readonly set: (model: M) => S },
  next: M,
  keeping: Pick<Keeping<M, unknown>, "count">,
): S => $.set({ ...next, counted: keeping.count(next) });
