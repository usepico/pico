import { type Entry, changedEntries, entriesOf } from "./derive.ts";
import { barOf } from "./model/bar.ts";
import {
  alsoTurned,
  changedPackages,
  neededPackages,
  type Switch,
  waitingForRestart,
} from "./model/plugins.ts";
import { type Row, sectionsOf } from "./model/rows.ts";
import type { Model } from "./state.ts";

const rowsOf = (model: Model): ReadonlyArray<Row> =>
  model.rows._tag === "Listed" ? model.rows.rows : [];

export const switchesOf = (model: Model): ReadonlyArray<Switch> =>
  model.plugins._tag === "Listed" ? model.plugins.switches : [];

// How many changes wait for a restart, of the settings pico listed and of the plugins in pico.toml.
export const pendingRestarts = (model: Model): number =>
  rowsOf(model).filter((row) => row.needsRestart).length +
  waitingForRestart(switchesOf(model)).length;

// The plugin the page is part of, whose requirements it needs to run.
const selfName = "pico/settings-ui";

// What the page shows, worked out from the model and from the Features plugins give for named types.
export const shownOf = (model: Model, supplied: Readonly<Record<string, string>>) => {
  const entries: ReadonlyArray<Entry> = entriesOf(
    sectionsOf(rowsOf(model)).flatMap((section) => section.rows),
    supplied,
  );
  const switches = switchesOf(model);
  const changed = changedEntries(entries, model.drafts);
  const changedSwitches = changedPackages(switches, model.chosen);
  const turned = alsoTurned(switches, model.chosen);
  const waiting = pendingRestarts(model);
  const onSettings = model.page === "settings";
  const bar = barOf({
    changes: onSettings ? changed.length : changedSwitches.length,
    alsoOff: onSettings ? 0 : turned.off.length,
    alsoOn: onSettings ? 0 : turned.on.length,
    waiting,
    outcome: model.outcome[model.page],
    restart: model.restart,
    connected: model.link !== "down",
  });
  return {
    entries,
    changed,
    switches,
    changedSwitches,
    turned,
    waiting,
    locked: neededPackages(switches, selfName),
    bar,
  };
};

export type Shown = ReturnType<typeof shownOf>;
