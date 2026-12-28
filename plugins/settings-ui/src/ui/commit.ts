import { Focus } from "./data.ts";
import { restartRecord } from "./model/stored.ts";
import type { Base } from "./state.ts";
import { restartOf } from "./transition/restart.ts";

export const focus = (model: Base, field: string | null) => Focus.make({ root: model.id, field });

// Sets the next model, and keeps what it changes in the page's record or in the restart at once, in the update
// that made the change, so that a reload right after an edit finds it, and so that every tab of the window
// shows the same changes. `stored` is what the model keeps in the page's record.
export const commit = <M extends Base, S, V>(
  $: { readonly model: M; readonly set: (model: M) => S },
  next: M,
  stored: (model: M) => V,
  keep: (value: V) => void,
): S => {
  const { model } = $;
  const after = stored(next);
  if (JSON.stringify(after) !== JSON.stringify(stored(model))) keep(after);
  if (restartOf(next) !== restartOf(model)) restartRecord.keep({ restart: restartOf(next) });
  return $.set(next);
};
