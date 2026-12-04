const set = "packages/host/src/config-set.test.ts";
const writes = "writes settings the plugin's schema accepts";
const rejects = "rejects settings the plugin's schema rejects";
const stale = "returns a conflict for a revision older than the table";
const raced = "returns a conflict when another writer changes the file";
const both = "lands two calls made at once on two plugins";
const roundTrip = "keeps the date-times and inf it shows as text";
const created = "creates user/ and pico.toml readable only by the user";
const linked = "writes through a symlinked pico.toml to its target";
const refused = "fails for an id no plugin has, for a plugin that did not load";
const inline = "writes all of plugins as one inline table";
const foreign = "never writes through a file beside pico.toml that the write did not create";
const relinked = "returns a conflict when pico.toml links to another file before the write renames";
const dangling = "fails and keeps the link when pico.toml links to a file that does not exist";
const noEnabled = "refuses enabled among the settings whatever the plugin's schema accepts";
const commented = "keeps every comment line when it removes a key";
const spaced = "keeps the bytes of every other line when it changes the spacing inside a value";
const realigned = "keeps the spacing of every line it does not change";
const bounded = "refuses a write that would change more than 1000 lines";
const edit = "packages/host/src/table-edit.ts";
const file = "packages/host/src/config-file.ts";
const plugin = "packages/host/src/config-plugin.ts";

export default [
  {
    id: "two writes of pico.toml run at once",
    file,
    find: "lock.withPermit(",
    replace: "Effect.uninterruptible(",
    catcher: { test: set, title: both },
  },
  {
    id: "a rewritten pico.toml takes a fixed mode",
    file,
    find: "(yield* fs.stat(target)).mode & 0o777",
    replace: "0o644",
    catcher: { test: set, title: linked },
  },
  {
    id: "the temporary file sits beside the symlink, which the rename replaces",
    file,
    find: "before.exists ? yield* fs.realPath(file) : file",
    replace: "file",
    catcher: { test: set, title: linked },
  },
  {
    id: "a new pico.toml is readable by others",
    file,
    find: "const newFileMode = 0o600;",
    replace: "const newFileMode = 0o644;",
    catcher: { test: set, title: created },
  },
  {
    id: "a home without user/ gets no pico.toml",
    file,
    find: "yield* fs.makeDirectory(path.dirname(target), { recursive: true });",
    replace: "",
    catcher: { test: set, title: created },
  },
  {
    id: "a missing pico.toml fails the write",
    file,
    find: 'Effect.catchIf(isNotFound, () => Effect.succeed({ exists: false, text: "" }))',
    replace: "Effect.tap(() => Effect.void)",
    catcher: { test: set, title: created },
  },
  {
    id: "a write replaces pico.toml even when it changed since the write read it",
    file,
    find: "now.text !== before.text ||",
    replace: "false ||",
    catcher: { test: set, title: raced },
  },
  {
    id: "a conflict after the read reports the revision the write read",
    file,
    find: "return conflict(revisionOf(now.toml.plugins.get(id)));",
    replace: "return conflict(revisionOf(current));",
    catcher: { test: set, title: raced },
  },
  {
    id: "a conflict leaves the temporary file behind",
    file,
    find: "return yield* Effect.as(removed, now);",
    replace: "return now;",
    catcher: { test: set, title: raced },
  },
  {
    id: "config_set writes over a newer table",
    file: plugin,
    find: 'if (revisionOf(current) !== revision) return { _tag: "Stale" } as const;',
    replace: "",
    catcher: { test: set, title: stale },
  },
  {
    id: "config_set drops the enabled key the file had",
    file: plugin,
    find: '"enabled" in table ? { ...kept, enabled: table.enabled } : kept',
    replace: "kept",
    catcher: { test: set, title: writes },
  },
  {
    id: "config_set writes settings the schema rejects",
    file: plugin,
    find: "yield* accepted(id, definition, kept);",
    replace: "",
    catcher: { test: set, title: rejects },
  },
  {
    id: "config_set writes a date-time sent back as text as text",
    file: plugin,
    find: "restored(settingsIn(table), settings)",
    replace: "settings",
    catcher: { test: set, title: roundTrip },
  },
  {
    id: "config_get leaves out the settings the plugin started with",
    file: plugin,
    find: "onSome: (started) => ({ settings: jsonOf(started) }),",
    replace: "onSome: () => ({}),",
    catcher: { test: set, title: writes },
  },
  {
    id: "config_get never says a restart is pending",
    file: plugin,
    find: "restartPending: canonical(table ?? {}) !== canonical(boot.plugins.get(id) ?? {}),",
    replace: "restartPending: false,",
    catcher: { test: "packages/host/src/plugins-list.test.ts", title: "says a restart is pending" },
  },
  {
    id: "config_get of a plugin of the host shows no settings",
    file: plugin,
    find: 'if (plugin._tag === "Host") return Effect.succeedSome({});',
    replace: 'if (plugin._tag === "Host") return Effect.succeedNone;',
    catcher: {
      test: "packages/host/src/host-plugins.test.ts",
      title: "stay on and take no settings",
    },
  },
  {
    id: "a rejected setting's message leaves out the field",
    file: "packages/host/src/plugin-table.ts",
    find: "rejects these settings: ${result.failure}",
    replace: "rejects these settings",
    catcher: { test: set, title: rejects },
  },
  {
    id: "config_set accepts settings the schema does not declare",
    file: "packages/host/src/plan.ts",
    find: 'onExcessProperty: "error"',
    replace: 'onExcessProperty: "ignore"',
    catcher: { test: set, title: rejects },
  },
  {
    id: "every table has one revision",
    file: "packages/host/src/revision.ts",
    find: 'Revision.make(Bun.SHA256.hash(canonical(table ?? {}), "hex").slice(0, 16))',
    replace: 'Revision.make("0")',
    catcher: { test: set, title: stale },
  },
  {
    id: "a conflict does not encode",
    file: "packages/host/src/write-result.ts",
    find: 'Schema.TaggedStruct("Conflict", { revision: Revision })',
    replace: 'Schema.TaggedStruct("Stale", { revision: Revision })',
    catcher: { test: set, title: stale },
  },
  {
    id: "config_get shows a date-time as the Date's text",
    file: "packages/host/src/toml-value.ts",
    find: "if (Predicate.isDate(value)) return value.toISOString();",
    replace: "if (Predicate.isDate(value)) return String(value);",
    catcher: { test: set, title: roundTrip },
  },
  {
    id: "config_get shows inf as Infinity",
    file: "packages/host/src/toml-value.ts",
    find: 'value > 0 ? "inf" : "-inf"',
    replace: 'value > 0 ? "Infinity" : "-inf"',
    catcher: { test: set, title: roundTrip },
  },
  {
    id: "a new table goes where toml-patch puts it",
    file: "packages/host/src/table-edit.ts",
    find: "if (tableIn(before.success, id) === undefined) {",
    replace: "if (false) {",
    catcher: { test: set, title: created },
  },
  {
    id: "a new table that does not read back is not handed to toml-patch",
    file: "packages/host/src/table-edit.ts",
    find: "if (Result.isSuccess(added)) return added;",
    replace: "return added;",
    catcher: { test: set, title: inline },
  },
  {
    id: "an unchanged value is handed to toml-patch as effect parsed it",
    file: "packages/host/src/table-edit.ts",
    find: "if (before !== undefined && canonical(before) === canonical(after)) return written;",
    replace: "",
    catcher: { test: set, title: roundTrip },
  },
  {
    id: "an unknown id reads as a plugin",
    file: "packages/host/src/known-plugin.ts",
    find: "return plugin === undefined",
    replace: "return false",
    catcher: { test: set, title: refused },
  },
  {
    id: "a write opens its temporary file through a path that already exists",
    file,
    find: 'fs.open(temporary, { flag: "wx", mode })',
    replace: 'fs.open(temporary, { flag: "w", mode })',
    catcher: { test: set, title: foreign },
  },
  {
    id: "every write names its temporary file the same",
    file,
    find: "(draw) => `${target}.${draw.toString(16)}.tmp`",
    replace: "() => `${target}.tmp`",
    catcher: { test: set, title: foreign },
  },
  {
    id: "a write removes a temporary file it could not create",
    file,
    find: 'Effect.flatMap(fs.open(temporary, { flag: "wx", mode }), (handle) =>',
    replace:
      'Effect.flatMap(fs.open(temporary, { flag: "wx", mode }).pipe(Effect.onError(() => removed)), (handle) =>',
    catcher: { test: set, title: foreign },
  },
  {
    id: "a write renames into the file pico.toml no longer links to",
    file,
    find: "(before.exists && (yield* fs.realPath(file)) !== target)",
    replace: "false",
    catcher: { test: set, title: relinked },
  },
  {
    id: "a write replaces a pico.toml link to a missing file with a file",
    file,
    find: "if (!before.exists) yield* unlinked;",
    replace: "",
    catcher: { test: set, title: dangling },
  },
  {
    id: "config_set leaves enabled among the settings to the plugin's schema",
    file: plugin,
    find: 'if (Object.hasOwn(settings, "enabled"))',
    replace: "if (false)",
    catcher: { test: set, title: noEnabled },
  },
  {
    id: "a removed key takes the comment lines toml-patch drops with it",
    file: edit,
    find: 'if (comments.has(before)) lines.push(old[before] ?? "");',
    replace: "",
    catcher: { test: set, title: commented },
  },
  {
    id: "a line inside a string that starts with # counts as a comment",
    file: edit,
    find: "const dropped = new Set(group);",
    replace: "const dropped = new Set<number>();",
    catcher: { test: set, title: commented },
  },
  {
    id: "a group of lines that fails as a whole keeps none of them",
    file: edit,
    find: "if (items.length === 1) return [];",
    replace: "return [];",
    catcher: { test: set, title: commented },
  },
  {
    id: "toml-patch realigns a comment on a line the write does not change",
    file: edit,
    find: "passing(respaced, (group) => readsAs(respacedIn(lines, group), intended)),",
    replace: "[],",
    catcher: { test: set, title: realigned },
  },
  {
    id: "a line whose spacing inside a value changed goes back as it was",
    file: edit,
    find: "passing(respaced, (group) => readsAs(respacedIn(lines, group), intended)),",
    replace: "respaced,",
    catcher: { test: set, title: spaced },
  },
  {
    id: "an edit may change any number of lines",
    file: "packages/host/src/line-diff.ts",
    find: "const mostChanges = 1000;",
    replace: "const mostChanges = Infinity;",
    catcher: { test: set, title: bounded },
  },
];
