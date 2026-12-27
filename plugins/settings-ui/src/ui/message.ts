import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import type * as Html from "effect/ui/html/Html";
import { DaemonApi } from "@usepico/daemon/api";
import { SettingsApi } from "@usepico/settings/api";
import { Draft } from "./model/draft.ts";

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
