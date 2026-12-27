import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import { Page, Rows, Statuses } from "./message.ts";
import { Outcome, Restart } from "./model/bar.ts";
import { Draft, Problem } from "./model/draft.ts";
import { Switch } from "./model/plugins.ts";
import { load } from "./model/stored.ts";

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

export const initial = (): Model => {
  const stored = load();
  return {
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
