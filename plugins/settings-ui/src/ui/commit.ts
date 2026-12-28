import { Focus } from "./data.ts";
import { keep, keepRestart, type Stored, type Unsaved } from "./model/stored.ts";
import type { Model } from "./state.ts";

const unsavedOf = (model: Model): Unsaved => ({
  drafts: model.drafts,
  chosen: model.chosen,
});

const restartOf = (model: Model): Stored["restart"] =>
  model.restart !== "restarting" ? "none" : model.sawDown ? "gone" : "asked";

// The model after another Settings tab of the window changed the record: the changes it has, and a restart it
// began or saw pico leave. The model itself when the record says what it already knows.
export const keptBy = (model: Model, stored: Stored): Model => {
  const began = stored.restart !== "none" && model.restart === "none";
  const seenGone = model.restart === "restarting" && stored.restart === "gone" && !model.sawDown;
  if (
    !began &&
    !seenGone &&
    JSON.stringify(unsavedOf(model)) ===
      JSON.stringify({ drafts: stored.drafts, chosen: stored.chosen })
  )
    return model;
  return {
    ...model,
    drafts: stored.drafts,
    chosen: stored.chosen,
    problems: Object.fromEntries(
      Object.entries(model.problems).filter(([key]) => Object.hasOwn(stored.drafts, key)),
    ),
    restart: began ? "restarting" : model.restart,
    sawDown: began ? stored.restart === "gone" : seenGone || model.sawDown,
    waited: began ? 0 : model.waited,
  };
};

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
  if (restartOf(next) !== restartOf(model)) keepRestart(restartOf(next));
  return $.set(next);
};
