import { changedPackages } from "../model/plugins.ts";
import { PluginsState, type Model } from "../state.ts";
import type { Shown } from "../shown.ts";
import { switchesOf } from "../shown.ts";
import type { Statuses, Switches } from "../message.ts";
import { settled } from "./outcome.ts";
import { without } from "../model/keyed.ts";

// A restart is given up on after this many polls that find pico there without ever having seen it gone.
const giveUpAfter = 15;

// The changes still different from what pico.toml chooses.
const prunedChoices = (model: Model) =>
  Object.fromEntries(
    Object.entries(model.chosen).filter(([pkg, on]) =>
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
  if (!heard.connected) return { model: { ...model, sawDown: true, waited: 0 }, back: false };
  if (model.sawDown || model.waited + 1 >= giveUpAfter)
    return { model: { ...model, restart: "back", sawDown: false, waited: 0 }, back: true };
  return { model: { ...model, waited: model.waited + 1 }, back: false };
};

export const flipped = (model: Model, pkg: string, on: boolean): Model | null => {
  const one = switchesOf(model).find((each) => each.package === pkg);
  if (one === undefined) return null;
  const chosen = on === one.enabled ? without(model.chosen, pkg) : { ...model.chosen, [pkg]: on };
  return { ...model, chosen, outcome: settled(model.outcome, "plugins", { _tag: "None" }) };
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
