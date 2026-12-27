import { changedPackages } from "../model/plugins.ts";
import { PluginsState, type Model } from "../state.ts";
import type { Shown } from "../shown.ts";
import { pendingRestarts, switchesOf } from "../shown.ts";
import type { Statuses, Switches } from "../state.ts";
import { calm, settled } from "./outcome.ts";
import { without } from "../model/keyed.ts";

// A restart that no poll has seen pico go for, or answered for, is given up on after these polls.
const giveUpUnseen = 15;
const giveUpGone = 60;

// The changes still different from what pico.toml chooses. A plugin whose save is in flight keeps its change
// until the answer, which says what pico.toml chose.
const prunedChoices = (model: Model) =>
  model.plugins._tag !== "Listed"
    ? model.chosen
    : Object.fromEntries(
        Object.entries(model.chosen).filter(
          ([pkg, on]) =>
            Object.hasOwn(model.sentPlugins, pkg) ||
            switchesOf(model).some((one) => one.package === pkg && one.enabled !== on),
        ),
      );

interface Polled {
  readonly connected: boolean;
  readonly statuses: typeof Statuses.Type | null;
  readonly switches: typeof Switches.Type | null;
  readonly failed: string | null;
}

// What a poll tells: whether pico is there, the plugins pico.toml chooses, and how far a restart has come.
export const polled = (
  before: Model,
  heard: Polled,
): { readonly model: Model; readonly back: boolean } => {
  let model: Model = { ...before, link: heard.connected ? "up" : "down" };
  const { switches } = heard;
  if (switches !== null) {
    model = {
      ...model,
      plugins:
        switches._tag === "Unreadable"
          ? PluginsState.Unreadable({ message: switches.message })
          : PluginsState.Listed({ switches: switches.plugins, statuses: heard.statuses ?? [] }),
    };
    model = { ...model, chosen: prunedChoices(model) };
  } else if (heard.failed !== null && before.plugins._tag !== "Listed") {
    model = { ...model, plugins: PluginsState.Failed({ text: heard.failed }) };
  }
  if (model.restart !== "restarting") return { model, back: false };
  const waited = model.waited + 1;
  if (!heard.connected) {
    if (waited >= giveUpGone)
      return { model: { ...model, restart: "none", waited: 0 }, back: false };
    return { model: { ...model, sawDown: true, waited }, back: false };
  }
  // A restart that applied what waited for it has no change left that waits.
  if (model.sawDown || pendingRestarts(model) === 0)
    return { model: { ...model, restart: "back", sawDown: false, waited: 0 }, back: true };
  if (waited >= giveUpUnseen)
    return {
      model: {
        ...model,
        restart: "none",
        waited: 0,
        outcome: settled(model.outcome, model.page, {
          _tag: "Refused",
          message: "pico did not restart. Press Restart pico to try again.",
        }),
      },
      back: false,
    };
  return { model: { ...model, waited }, back: false };
};

// What the plugin will be in pico.toml once the save in flight is answered, or is now when none is.
const baselineOf = (model: Model, one: { readonly package: string; readonly enabled: boolean }) =>
  Object.hasOwn(model.sentPlugins, one.package)
    ? model.sentPlugins[one.package] === true
    : one.enabled;

// The user's choice for a plugin. A choice that is the baseline is no change; a save in flight stays in flight.
export const chose = (model: Model, pkg: string, on: boolean): Model | null => {
  const one = switchesOf(model).find((each) => each.package === pkg);
  if (one === undefined) return null;
  const chosen =
    on === baselineOf(model, one) ? without(model.chosen, pkg) : { ...model.chosen, [pkg]: on };
  return { ...model, chosen, outcome: calm(model.outcome, "plugins") };
};

// Undo puts the plugin back as pico.toml has it now, which during a save is a change from what the save sets.
export const undone = (model: Model, pkg: string): Model | null => {
  const one = switchesOf(model).find((each) => each.package === pkg);
  return one === undefined ? null : chose(model, pkg, one.enabled);
};

// The packages to switch, as the user chose them, or null when nothing changed.
export const toSwitch = (model: Model, shown: Shown) => {
  const changes = changedPackages(shown.switches, model.chosen);
  return changes.length === 0
    ? null
    : Object.fromEntries(changes.map((pkg) => [pkg, model.chosen[pkg] === true]));
};

// What pico.toml chooses after a save: the answer of pico, or else what was sent.
export const switched = (model: Model, switches: typeof Switches.Type | null): Model => {
  const listed = model.plugins;
  const plugins =
    switches?._tag === "Switches" && listed._tag === "Listed"
      ? PluginsState.Listed({ switches: switches.plugins, statuses: listed.statuses })
      : listed._tag === "Listed"
        ? PluginsState.Listed({
            switches: listed.switches.map((one) =>
              Object.hasOwn(model.sentPlugins, one.package)
                ? { ...one, enabled: model.sentPlugins[one.package] === true }
                : one,
            ),
            statuses: listed.statuses,
          })
        : listed;
  const next: Model = {
    ...model,
    plugins,
    sentPlugins: {},
    outcome: settled(model.outcome, "plugins", { _tag: "Saved" }),
  };
  return { ...next, chosen: prunedChoices(next) };
};
