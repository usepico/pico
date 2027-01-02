import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import { Outcome, Restart } from "./model/bar.ts";
import { Draft, Problem } from "./model/draft.ts";
import { Switch } from "./model/plugins.ts";
import { type Restarted, recordedRestart } from "./model/stored.ts";

import type * as Html from "effect/ui/html/Html";
import { DaemonApi } from "@usepico/daemon/api";
import { SettingsApi } from "@usepico/settings/api";

export const Rows = SettingsApi.actions.list.output;
const SecretRows = SettingsApi.actions.secrets.output;
export const Switches = DaemonApi.actions.switches.output;
export const Statuses = DaemonApi.actions.plugins.output.fields.plugins;
export const RestrictedStart = DaemonApi.actions.plugins.output.fields.restricted;

// What both pages are told and ask. Each page adds its own.
const shared = {
  // What pico said to the poll that goes on while the page is open: whether it is there, what each plugin
  // made of its start, and the plugins pico.toml chooses.
  Polled: {
    connected: Schema.Boolean,
    statuses: Schema.NullOr(Statuses),
    restricted: RestrictedStart,
    switches: Schema.NullOr(Switches),
    failed: Schema.NullOr(Schema.String),
  },
  Listed: { rows: Rows },
  // Another tab of the window changed what it keeps: its unsaved changes, or a restart.
  Kept: {},
  ListFailed: { text: Schema.String },
  Found: { text: Schema.String },
  ClearedFind: {},
  ToggledReview: {},
  PressedSave: {},
  PressedDiscard: {},
  PressedRestart: {},
  SaveFailed: { text: Schema.String, unanswered: Schema.Boolean },
  RestartFailed: { text: Schema.String },
  NoticeEnded: { what: Schema.Literals(["saved", "back"]) },
};

export const SharedMessage = UiSchema.TaggedEnum(shared);

export const SettingsMessage = UiSchema.TaggedEnum({
  ...shared,
  Edited: { key: Schema.String, item: Schema.NullOr(Schema.Int), draft: Draft },
  // The controls the page counts its changes under changed.
  Recounted: {},
  Added: { key: Schema.String },
  Removed: { key: Schema.String, id: Schema.Int },
  Renamed: { key: Schema.String, id: Schema.Int, name: Schema.String },
  Undone: { key: Schema.String },
  Reset: { key: Schema.String },
  // ticket orders the lists by when they were asked for: a list never replaces one asked for after it.
  SecretsListed: { rows: SecretRows, ticket: Schema.Int },
  SecretsListFailed: { text: Schema.String },
  OpenedSecret: { key: Schema.String },
  TypedSecret: { key: Schema.String, text: Schema.String },
  CancelledSecret: { key: Schema.String },
  PressedSaveSecret: { key: Schema.String },
  PressedRemoveSecret: { key: Schema.String },
  // The save or remove sent with this id ended. rows is what pico lists now, asked for with this ticket.
  SavedSecret: {
    key: Schema.String,
    id: Schema.Int,
    rows: Schema.NullOr(SecretRows),
    ticket: Schema.Int,
  },
  FailedSecret: {
    key: Schema.String,
    id: Schema.Int,
    text: Schema.String,
    rows: Schema.NullOr(SecretRows),
    ticket: Schema.Int,
  },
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
});

const LoadFailure = Schema.Struct({ plugin: Schema.String, reason: Schema.String });

export const PluginsMessage = UiSchema.TaggedEnum({
  ...shared,
  Flipped: { package: Schema.String, on: Schema.Boolean },
  UndonePlugin: { package: Schema.String },
  SwitchedPlugins: { switches: Schema.NullOr(Switches) },
  RefusedSwitch: { message: Schema.String },
  // The plugins whose UI the window failed to load, now and after each change.
  FailedToLoad: { failures: Schema.Array(LoadFailure) },
});

export type H<Msg> = Html.H<Msg>;

// The messages both pages' shared views send, which each page's Message has under these names.
export interface Asks<Msg> {
  readonly Found: (fields: { readonly text: string }) => Msg;
  readonly ClearedFind: () => Msg;
  readonly ToggledReview: () => Msg;
  readonly PressedSave: () => Msg;
  readonly PressedDiscard: () => Msg;
  readonly PressedRestart: () => Msg;
}

const RowsState = UiSchema.TaggedEnum({
  Loading: {},
  Failed: { text: Schema.String },
  Listed: { rows: Rows },
});

const PluginsState = UiSchema.TaggedEnum({
  Loading: {},
  Failed: { text: Schema.String },
  Unreadable: { message: Schema.String },
  Listed: { switches: Schema.Array(Switch), statuses: Statuses, restricted: RestrictedStart },
});

// What both pages know. Each needs the settings and the plugins pico lists, to say how many changes wait
// for a restart.
const BaseModel = Schema.Struct({
  // Tells this page's elements from those of another tab in the same document.
  id: Schema.String,
  // Whether pico answered the last poll; unknown until the first.
  link: Schema.Literals(["unknown", "up", "down"]),
  rows: RowsState,
  plugins: PluginsState,
  find: Schema.String,
  // How the last save of this page ended, until the user changes something here.
  outcome: Outcome,
  restart: Restart,
  // Whether pico was seen gone since the restart began, and how many polls found it there without that.
  sawDown: Schema.Boolean,
  waited: Schema.Int,
  review: Schema.Boolean,
  // The count this tab last wrote to its record or took over from a Kept, so that a tab writes only when its own
  // count moves, and two tabs that count differently do not tell each other in turn without end.
  counted: Schema.Int,
});
export type Base = typeof BaseModel.Type;

const SecretsState = UiSchema.TaggedEnum({
  Loading: {},
  Failed: { text: Schema.String },
  Listed: { rows: SecretRows },
});

const SecretEdit = Schema.Struct({
  typing: Schema.Boolean,
  text: Schema.String,
  sent: Schema.NullOr(Schema.Struct({ id: Schema.Int, version: Schema.Int })),
  error: Schema.NullOr(Schema.String),
  version: Schema.Int,
});

export const SettingsModel = Schema.Struct({
  ...BaseModel.fields,
  // The changes that are not saved. The row of a setting without an entry shows what pico has.
  drafts: Schema.Record(Schema.String, Draft),
  problems: Schema.Record(Schema.String, Schema.Array(Problem)),
  // What the save in flight sent, to tell what the user typed since from what pico now has.
  sent: Schema.Record(Schema.String, Schema.Json),
  // The secrets pico lists, and what the person is doing to each. Secrets are not drafts: the typed text lives
  // here and nowhere else, never in the window's storage, and a save applies at once.
  secrets: SecretsState,
  secretEdits: Schema.Record(Schema.String, SecretEdit),
  // How many saves and removes of secrets this page has sent. Each is named by its count, which is never reused.
  secretSends: Schema.Int,
  // The ticket of the newest list of the secrets that was applied.
  secretsTicket: Schema.Int,
});
export type SettingsModel = typeof SettingsModel.Type;

export const PluginsModel = Schema.Struct({
  ...BaseModel.fields,
  chosen: Schema.Record(Schema.String, Schema.Boolean),
  sent: Schema.Record(Schema.String, Schema.Boolean),
  failures: Schema.Array(LoadFailure),
});
export type PluginsModel = typeof PluginsModel.Type;

const restartOnOpen = {
  none: "none",
  asked: "restarting",
  gone: "restarting",
  back: "back",
  failed: "none",
} as const satisfies Record<Restarted, Restart>;

let opened = 0;

export const initialBase = (counted: number): Base => {
  const restart = recordedRestart();
  opened += 1;
  return {
    id: `settings-ui-${opened}`,
    link: "unknown",
    rows: RowsState.Loading(),
    plugins: PluginsState.Loading(),
    find: "",
    outcome: { _tag: "None" },
    restart: restartOnOpen[restart],
    sawDown: restart === "gone",
    waited: 0,
    review: false,
    counted,
  };
};

export { PluginsState, RowsState, SecretsState };
