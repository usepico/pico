import { changedPackages } from "../model/plugins.ts";
import { PluginsState, type PluginsModel, type Switches } from "../state.ts";
import { switchesOf } from "../shown.ts";
import { calm, saved } from "./outcome.ts";
import { without } from "../model/keyed.ts";

// The changes still different from what pico.toml chooses. A plugin whose save is in flight keeps its change
// until the answer, which says what pico.toml chose.
export const prunedChoices = (model: PluginsModel) =>
  model.plugins._tag !== "Listed"
    ? model.chosen
    : Object.fromEntries(
        Object.entries(model.chosen).filter(
          ([pkg, on]) =>
            Object.hasOwn(model.sent, pkg) ||
            switchesOf(model).some((one) => one.package === pkg && one.enabled !== on),
        ),
      );

// The user's choice for a plugin. A choice that is what pico.toml has is no change, except while the plugin's
// save is in flight: the choice stays, so that it is there when the answer comes, or when pico refuses.
export const chose = (model: PluginsModel, pkg: string, on: boolean): PluginsModel | null => {
  const one = switchesOf(model).find((each) => each.package === pkg);
  if (one === undefined) return null;
  const chosen =
    on === one.enabled && !Object.hasOwn(model.sent, pkg)
      ? without(model.chosen, pkg)
      : { ...model.chosen, [pkg]: on };
  return { ...model, chosen, outcome: calm(model.outcome) };
};

// Undo puts the plugin back as pico.toml has it now, which during a save is a change from what the save sets.
export const undone = (model: PluginsModel, pkg: string): PluginsModel | null => {
  const one = switchesOf(model).find((each) => each.package === pkg);
  return one === undefined ? null : chose(model, pkg, one.enabled);
};

// The packages to switch, as the user chose them, or null when nothing changed.
export const toSwitch = (model: PluginsModel) => {
  const changes = changedPackages(switchesOf(model), model.chosen);
  return changes.length === 0
    ? null
    : Object.fromEntries(changes.map((pkg) => [pkg, model.chosen[pkg] === true]));
};

// What pico.toml chooses after a save: the answer of pico, or else what was sent.
export const switched = (
  model: PluginsModel,
  switches: typeof Switches.Type | null,
): PluginsModel => {
  const listed = model.plugins;
  const plugins =
    switches?._tag === "Switches" && listed._tag === "Listed"
      ? PluginsState.Listed({
          switches: switches.plugins,
          statuses: listed.statuses,
          restricted: listed.restricted,
        })
      : listed._tag === "Listed"
        ? PluginsState.Listed({
            switches: listed.switches.map((one) =>
              Object.hasOwn(model.sent, one.package)
                ? { ...one, enabled: model.sent[one.package] === true }
                : one,
            ),
            statuses: listed.statuses,
            restricted: listed.restricted,
          })
        : listed;
  const next: PluginsModel = {
    ...model,
    plugins,
    sent: {},
    outcome: saved,
  };
  return { ...next, chosen: prunedChoices(next) };
};
