import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import { Outcome, Restart } from "./model/bar.ts";
import { Draft, Problem } from "./model/draft.ts";
import { Switch } from "./model/plugins.ts";
import { load } from "./model/stored.ts";

import type * as Html from "effect/ui/html/Html";
import { DaemonApi } from "@usepico/daemon/api";
import { SettingsApi } from "@usepico/settings/api";

export const Page = Schema.Literals(["settings", "plugins"]);
export type Page = typeof Page.Type;

export const Rows = SettingsApi.actions.list.output;
export const Switches = DaemonApi.actions.switches.output;
export const Statuses = DaemonApi.actions.plugins.output.fields.plugins;

export const Message = UiSchema.TaggedEnum({
  // What pico said to the poll that goes on while the page is open: whether it is there, what each plugin
  // made of its start, and the plugins pico.toml chooses.
  Polled: {
    connected: Schema.Boolean,
    statuses: Schema.NullOr(Statuses),
    switches: Schema.NullOr(Switches),
    failed: Schema.NullOr(Schema.String),
  },
  Listed: { rows: Rows },
  // Another Settings tab of the window changed what is unsaved, or began a restart.
  Kept: {},
  ListFailed: { text: Schema.String },
  ChoseTab: { page: Page },
  Found: { page: Page, text: Schema.String },
  ClearedFind: { page: Page },
  Edited: { key: Schema.String, item: Schema.NullOr(Schema.Int), draft: Draft },
  Added: { key: Schema.String },
  Removed: { key: Schema.String, id: Schema.Int },
  Renamed: { key: Schema.String, id: Schema.Int, name: Schema.String },
  Undone: { key: Schema.String },
  Reset: { key: Schema.String },
  Flipped: { package: Schema.String, on: Schema.Boolean },
  UndonePlugin: { package: Schema.String },
  ToggledReview: {},
  PressedSave: {},
  PressedDiscard: {},
  PressedRestart: {},
  SavedSettings: { rows: Schema.NullOr(Rows) },
  RefusedSettings: {
    problems: Schema.Array(
      Schema.Struct({
        key: Schema.String,
        path: Schema.Array(Schema.Union([Schema.String, Schema.Finite])),
        message: Schema.String,
      }),
    ),
  },
  SwitchedPlugins: { switches: Schema.NullOr(Switches) },
  RefusedSwitch: { message: Schema.String },
  SaveFailed: { page: Page, text: Schema.String, unanswered: Schema.Boolean },
  RestartFailed: { text: Schema.String },
  NoticeEnded: { what: Schema.Literals(["saved", "back"]) },
});

export type H = Html.H<typeof Message.Type>;

const RowsState = UiSchema.TaggedEnum({
  Loading: {},
  Failed: { text: Schema.String },
  Listed: { rows: Rows },
});

const PluginsState = UiSchema.TaggedEnum({
  Loading: {},
  Failed: { text: Schema.String },
  Unreadable: { message: Schema.String },
  Listed: { switches: Schema.Array(Switch), statuses: Statuses },
});

export const Model = Schema.Struct({
  // Tells this page's elements from those of another Settings tab in the same document.
  id: Schema.String,
  page: Page,
  // Whether pico answered the last poll; unknown until the first.
  link: Schema.Literals(["unknown", "up", "down"]),
  rows: RowsState,
  plugins: PluginsState,
  // The changes of each page that are not saved. The row of a setting or a plugin without an entry shows what
  // pico has.
  drafts: Schema.Record(Schema.String, Draft),
  chosen: Schema.Record(Schema.String, Schema.Boolean),
  problems: Schema.Record(Schema.String, Schema.Array(Problem)),
  finds: Schema.Struct({ settings: Schema.String, plugins: Schema.String }),
  outcome: Schema.Struct({ settings: Outcome, plugins: Outcome }),
  // What the save in flight sent, to tell what the user typed since from what pico now has.
  sent: Schema.Record(Schema.String, Schema.Json),
  sentPlugins: Schema.Record(Schema.String, Schema.Boolean),
  restart: Restart,
  // Whether pico was seen gone since the restart began, and how many polls found it there without that.
  sawDown: Schema.Boolean,
  waited: Schema.Int,
  review: Schema.Boolean,
});
export type Model = typeof Model.Type;

let opened = 0;

export const initial = (): Model => {
  const stored = load();
  opened += 1;
  return {
    id: `settings-ui-${opened}`,
    page: "settings",
    link: "unknown",
    rows: RowsState.Loading(),
    plugins: PluginsState.Loading(),
    drafts: stored.drafts,
    chosen: stored.chosen,
    problems: {},
    finds: { settings: "", plugins: "" },
    outcome: { settings: { _tag: "None" }, plugins: { _tag: "None" } },
    sent: {},
    sentPlugins: {},
    restart: stored.restarting ? "restarting" : "none",
    // A window that reloads because pico restarted has seen it go.
    sawDown: stored.restarting,
    waited: 0,
    review: false,
  };
};

export { PluginsState, RowsState };
