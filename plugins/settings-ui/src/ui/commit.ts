import { Focus } from "./data.ts";
import { keep, keepRestarting, type Unsaved } from "./model/stored.ts";
import type { Model } from "./state.ts";

export const unsavedOf = (model: Model): Unsaved => ({
  drafts: model.drafts,
  chosen: model.chosen,
});

export const focus = (model: Model, field: string) => Focus.make({ root: model.id, field });

// Sets the next model, and keeps what it changes in what is unsaved or in the restart at once, in the update
// that made the change, so that a reload right after an edit finds it, and so that every Settings tab of the
// window shows the same changes.
export const put = <S>(
  $: { readonly model: Model; readonly set: (model: Model) => S },
  next: Model,
): S => {
  const { model } = $;
  if (JSON.stringify(unsavedOf(next)) !== JSON.stringify(unsavedOf(model))) keep(unsavedOf(next));
  if ((next.restart === "restarting") !== (model.restart === "restarting"))
    keepRestarting(next.restart === "restarting");
  return $.set(next);
};
