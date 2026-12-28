import { type Entry, changedEntries, entriesOf } from "./derive.ts";
import { type Bar, barOf } from "./model/bar.ts";
import {
  alsoTurned,
  changedPackages,
  neededPackages,
  type Switch,
  waitingForRestart,
} from "./model/plugins.ts";
import { type Row, sectionsOf } from "./model/rows.ts";
import type { Base, PluginsModel, SettingsModel } from "./state.ts";

const rowsOf = (model: Base): ReadonlyArray<Row> =>
  model.rows._tag === "Listed" ? model.rows.rows : [];

export const switchesOf = (model: Base): ReadonlyArray<Switch> =>
  model.plugins._tag === "Listed" ? model.plugins.switches : [];

// How many changes wait for a restart, of the settings pico listed and of the plugins in pico.toml.
export const pendingRestarts = (model: Base): number =>
  rowsOf(model).filter((row) => row.needsRestart).length +
  waitingForRestart(switchesOf(model)).length;

// The plugin the pages are part of, whose requirements they need to run.
const selfName = "pico/settings-ui";

// The unsaved changes a page counts. The window may hold changes before pico has listed what they are
// measured against, after a reload or while pico is gone, and then the page counts what it holds, unless pico
// answered and could not list.
const counted = (
  model: Base,
  listed: { readonly _tag: string },
  measured: number,
  held: number,
): number =>
  listed._tag === "Listed" ? measured : listed._tag === "Loading" || model.link !== "up" ? held : 0;

const barFor = (
  model: Base,
  changes: number,
  also: { readonly off: number; readonly on: number },
): Bar =>
  barOf({
    changes,
    alsoOff: also.off,
    alsoOn: also.on,
    waiting: pendingRestarts(model),
    outcome: model.outcome,
    restart: model.restart,
    connected: model.link !== "down",
  });

// `listed` tells whether the changes can be listed and saved: while pico has not listed what they are measured
// against, the bar says how many the page holds and offers only Discard.

// What the Settings page shows, worked out from the model and from the Features plugins give for named types.
export const settingsShownOf = (
  model: SettingsModel,
  supplied: Readonly<Record<string, string>>,
) => {
  const entries: ReadonlyArray<Entry> = entriesOf(
    sectionsOf(rowsOf(model)).flatMap((section) => section.rows),
    supplied,
  );
  const changed = changedEntries(entries, model.drafts);
  const changes = counted(model, model.rows, changed.length, Object.keys(model.drafts).length);
  return {
    entries,
    changed,
    changes,
    listed: model.rows._tag === "Listed",
    bar: barFor(model, changes, { off: 0, on: 0 }),
  };
};

export type SettingsShown = ReturnType<typeof settingsShownOf>;

// What the Plugins page shows.
export const pluginsShownOf = (model: PluginsModel) => {
  const switches = switchesOf(model);
  const changedSwitches = changedPackages(switches, model.chosen);
  const turned = alsoTurned(switches, model.chosen);
  const changes = counted(
    model,
    model.plugins,
    changedSwitches.length,
    Object.keys(model.chosen).length,
  );
  return {
    switches,
    changedSwitches,
    turned,
    changes,
    listed: model.plugins._tag === "Listed",
    locked: neededPackages(switches, selfName),
    bar: barFor(model, changes, { off: turned.off.length, on: turned.on.length }),
  };
};

export type PluginsShown = ReturnType<typeof pluginsShownOf>;
