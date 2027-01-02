import * as Schema from "effect/Schema";

export const PageId = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{12}$/u, { expected: "a page id in 12 lowercase hex digits" }),
);

export const PageFile = Schema.Struct({
  path: Schema.String,
  sha256: Schema.String,
  size: Schema.Int,
  type: Schema.String,
});
export type PageFile = typeof PageFile.Type;

export const shellNames = ["desktop", "phone"] as const;
export type ShellName = (typeof shellNames)[number];

const ShellFiles = Schema.Struct({
  desktop: Schema.Array(PageFile),
  phone: Schema.Array(PageFile),
});

// page/<id>/page.json. The files of a shell are in page/<id>/<shell>/, and `shells` lists everything that
// shell's index.html loads. `code` lists the files beside them that a host's own program runs, which a
// page never loads and a host hands to no client.
export const Page = Schema.fromJsonString(
  Schema.Struct({ id: PageId, version: Schema.String, shells: ShellFiles, code: ShellFiles }),
);

// The plugins a page holds, in its index.html, each with its module's path beside page.js, and an id that
// stays while what that module is made of does.
export const PageContent = Schema.fromJsonString(
  Schema.Struct({
    id: PageId,
    plugins: Schema.Array(
      Schema.Struct({ package: Schema.String, entry: Schema.String, id: Schema.String }),
    ),
  }),
);
export type PageContent = typeof PageContent.Type;

const PluginRow = Schema.Struct({
  package: Schema.String,
  // Null for a user plugin that did not load. One of pico's own is named by its package also when it is off.
  name: Schema.NullOr(Schema.String),
  status: Schema.Union([
    Schema.TaggedStruct("On", {}),
    // problem is false when pico.toml or the plugin itself turned it off. restricted is true for a plugin
    // that is off only because this start runs restricted, and then reason is short: Started.restricted
    // tells why.
    Schema.TaggedStruct("Off", {
      reason: Schema.String,
      problem: Schema.Boolean,
      restricted: Schema.Boolean,
    }),
  ]),
});
export type PluginRow = typeof PluginRow.Type;

// One start that pico-launcher saw end by itself. It holds either the problems a refused daemon
// reported or the last lines the daemon printed, and it may hold private text from the daemon's output.
export const FailedStart = Schema.Struct({
  restricted: Schema.Boolean,
  at: Schema.String,
  ended: Schema.String,
  code: Schema.NullOr(Schema.Int),
  problems: Schema.optionalKey(Schema.Array(Schema.String)),
  lines: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type FailedStart = typeof FailedStart.Type;

export const Restricted = Schema.Struct({
  id: Schema.String,
  failures: Schema.Array(FailedStart),
  home: Schema.String,
  log: Schema.String,
});
export type Restricted = typeof Restricted.Type;

export const Started = Schema.Struct({
  page: PageId,
  plugins: Schema.Array(PluginRow),
  restricted: Schema.NullOr(Restricted),
});
export type Started = typeof Started.Type;

// page/current.json: the page and the plugins of the last start that became ready, by the daemon pid.
export const Current = Schema.fromJsonString(
  Schema.Struct({ ...Started.fields, previous: Schema.NullOr(PageId), pid: Schema.Int }),
);
