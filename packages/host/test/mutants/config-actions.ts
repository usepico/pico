const set = "packages/host/src/config-set.test.ts";
const written = "packages/host/src/config-file.test.ts";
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
const bounded = "refuses a write that would remove and add more than 1000 lines";
const edit = "packages/host/src/table-edit.ts";
const merge = "packages/host/src/line-merge.ts";
const text = "packages/host/src/config-text.test.ts";
const added = "put a key config_set adds after the table's last key";
const switched = "put the enabled key a switch adds after the table's last line";
const lonely = "put a key under the header of a table that holds only a comment";
const blank = "keep the blank lines toml-patch would drop after a table with no keys";
const multiline = "keep a changed multi-line string multi-line in its quote style";
const crlf = "keep the line endings of a pico.toml that ends its lines with CRLF";
const crlfEnd =
  "end every line a write adds with CRLF in a CRLF pico.toml that has no final newline";
const byHand = "refuse a write that toml-patch lays out as other values";
const long = "change one line of a 1001-line string by writing that line alone";
const ending = "keep the file's final newline as it was, or its lack of one";
const marked = "keep a byte order mark at the start of pico.toml";
const latin = "refuse to write a pico.toml that is not UTF-8";
const resolving = "returns a conflict for a hand edit made while the write resolves pico.toml";
const appeared = "returns a conflict and keeps the link when a link to a missing file appears";
const counted = "count every line a write changes toward the 1000-line cap";
const spelled = "keep how each unchanged line of a changed multi-line string spells its escapes";
const garbled =
  "return a conflict when another writer puts bytes that are not UTF-8 into pico.toml";
const showedUp =
  "returns a conflict when a file or a link to one appears at an absent pico.toml just after the write reads it";
const nonTable =
  "refuses a plugin whose value in pico.toml is not a table, so the plugin stays off";
const string = "packages/host/src/multiline-string.ts";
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
    catcher: { test: written, title: linked },
  },
  {
    id: "the temporary file sits beside the symlink, which the rename replaces",
    file,
    find: "const target = before.exists ? yield* fs.realPath(file) : file;",
    replace: "const target = file;",
    catcher: { test: written, title: linked },
  },
  {
    id: "a new pico.toml is readable by others",
    file,
    find: "const newFileMode = 0o600;",
    replace: "const newFileMode = 0o644;",
    catcher: { test: written, title: created },
  },
  {
    id: "a home without user/ gets no pico.toml",
    file,
    find: "yield* fs.makeDirectory(path.dirname(target), { recursive: true });",
    replace: "",
    catcher: { test: written, title: created },
  },
  {
    id: "a missing pico.toml fails the write",
    file,
    find: 'Effect.catchIf(isNotFound, () => Effect.succeed({ exists: false, text: "", utf8: true }))',
    replace: "Effect.tap(() => Effect.void)",
    catcher: { test: written, title: created },
  },
  {
    id: "a write replaces pico.toml even when it changed since the write read it",
    file,
    find: "now.text !== before.text ||",
    replace: "false ||",
    catcher: { test: written, title: raced },
  },
  {
    id: "a conflict after the read reports the revision the write read",
    file,
    find: "return conflict(revisionOf(now.toml.plugins.get(id)));",
    replace: "return conflict(revisionOf(current));",
    catcher: { test: written, title: raced },
  },
  {
    id: "a conflict leaves the temporary file behind",
    file,
    find: "return yield* Effect.as(removed, now);",
    replace: "return now;",
    catcher: { test: written, title: raced },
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
    file: "packages/host/src/api/write-result.ts",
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
    catcher: { test: written, title: created },
  },
  {
    id: "a new table that does not read back is not handed to toml-patch",
    file: "packages/host/src/table-edit.ts",
    find: "if (Result.isSuccess(added) || added.failure !== unreadable) return added;",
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
    catcher: { test: written, title: foreign },
  },
  {
    id: "every write names its temporary file the same",
    file,
    find: "(draw) => `${target}.${draw.toString(16)}.tmp`",
    replace: "() => `${target}.tmp`",
    catcher: { test: written, title: foreign },
  },
  {
    id: "a write removes a temporary file it could not create",
    file,
    find: 'Effect.flatMap(fs.open(temporary, { flag: "wx", mode }), (handle) =>',
    replace:
      'Effect.flatMap(fs.open(temporary, { flag: "wx", mode }).pipe(Effect.onError(() => removed)), (handle) =>',
    catcher: { test: written, title: foreign },
  },
  {
    id: "a write renames into the file pico.toml no longer links to",
    file,
    find: "now.text !== before.text ||\n            resolved !== target;",
    replace: "now.text !== before.text;",
    catcher: { test: written, title: relinked },
  },
  {
    id: "a pico.toml link to a missing file gives a conflict instead of a failure naming the link",
    file,
    find: "const link = yield* fs.readLink(file);",
    replace: "return now;\n      const link = yield* fs.readLink(file);",
    catcher: { test: written, title: dangling },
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
    file: merge,
    find: 'if (kept.has(before)) lines.push(old[before] ?? "");',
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
  {
    id: "a write leaves out the byte order mark",
    file,
    find: "onSuccess: (edited) => Effect.succeed(`${mark}${edited}`),",
    replace: "onSuccess: (edited) => Effect.succeed(edited),",
    catcher: { test: text, title: marked },
  },
  {
    id: "a write rewrites a pico.toml that is not UTF-8",
    file,
    find: "if (!before.utf8)",
    replace: "if (false)",
    catcher: { test: text, title: latin },
  },
  {
    id: "a write resolves pico.toml after its last read",
    file,
    find: "const resolved = before.exists\n            ? yield* fs.realPath(file)\n            : (yield* vacant)\n              ? file\n              : undefined;\n          const now = yield* textNow;",
    replace:
      "const now = yield* textNow;\n          const resolved = before.exists\n            ? yield* fs.realPath(file)\n            : (yield* vacant)\n              ? file\n              : undefined;",
    catcher: { test: written, title: resolving },
  },
  {
    id: "a changed multi-line string goes to toml-patch, which writes it on one line",
    file: edit,
    find: "const withStrings = multilineKept(whole, old, strings, id, tableIn(before.success, id), table);",
    replace: "const withStrings = whole;",
    catcher: { test: text, title: long },
  },
  {
    id: "a multi-line string in a CRLF file is written with LF line breaks",
    file: edit,
    find: "multilineLike(spot.raw, now, newLine)",
    replace: 'multilineLike(spot.raw, now, "\\n")',
    catcher: { test: text, title: crlf },
  },
  {
    id: "a file without a final newline is edited with a last line that ends unlike the others",
    file: merge,
    find: 'text === "" || finalNewLine(text) !== undefined ? text : `${text}${newLineOf(text)}`;',
    replace: "text;",
    catcher: { test: text, title: crlfEnd },
  },
  {
    id: "the lines a write adds to a CRLF file end with LF",
    file: merge,
    find: 'export const newLineOf = (text: string) => /\\r?\\n/u.exec(text)?.[0] ?? "\\n";',
    replace: 'export const newLineOf = (_: string) => "\\n";',
    catcher: { test: text, title: crlfEnd },
  },
  {
    id: "the comment check reads the text that lost its final newline",
    file: edit,
    find: "if (!keepsEvery(commentLines, lines))",
    replace: 'if (!keepsEvery(commentLines, edited.split("\\n")))',
    catcher: { test: text, title: crlfEnd },
  },
  {
    id: "a refused write does not tell the user to edit pico.toml by hand",
    file: "packages/host/src/config-file.ts",
    find: "${problem}; edit the file by hand to make this change",
    replace: "${problem}",
    catcher: { test: text, title: byHand },
  },
  {
    id: "a key toml-patch adds stays below the comments that introduce the next table",
    file: merge,
    find: "if (start < out.length) out.splice(start, 0, ...lines);",
    replace: "if (false) out.splice(start, 0, ...lines);",
    catcher: { test: text, title: added },
  },
  {
    id: "the last table of the file takes new keys below its trailing comments",
    file: merge,
    find: "closes = true;",
    replace: "closes = false;",
    catcher: { test: text, title: switched },
  },
  {
    id: "a moved key brings the blank lines toml-patch adds with it",
    file: merge,
    find: 'const lines = run.filter(([, after]) => !isBlank(edited[after ?? -1] ?? ""));',
    replace: "const lines = [...run];",
    catcher: { test: text, title: lonely },
  },
  {
    id: "a table header may pair as removed and added again",
    file: edit,
    find: "aligned(from, to, anchorsOf(from, to, headers))",
    replace: "aligned(from, to, [])",
    catcher: { test: text, title: lonely },
  },
  {
    id: "blank lines toml-patch drops stay dropped",
    file: merge,
    find: "keptIn(runs, old.comments, old.blanks),",
    replace: "old.comments,",
    catcher: { test: text, title: blank },
  },
  {
    id: "a blank line inside a multi-line string counts as formatting",
    file: merge,
    find: "isBlank(text) && !inside.has(index)",
    replace: "isBlank(text)",
    catcher: { test: text, title: multiline },
  },
  {
    id: "an edit that removes the last line takes the final newline with it",
    file: merge,
    find: "if (was !== undefined && now === undefined) return `${text}${was}`;",
    replace: "",
    catcher: { test: text, title: ending },
  },
  {
    id: "a file without a final newline gets one",
    file: merge,
    find: "if (was === undefined && now !== undefined) return text.slice(0, -now.length);",
    replace: "",
    catcher: { test: text, title: ending },
  },
  {
    id: "a literal string takes a value it cannot hold",
    file: string,
    find: "if (opener === \"'''\" && literal)",
    replace: "if (opener === \"'''\")",
    catcher: { test: text, title: multiline },
  },
  {
    id: "a changed literal string becomes a basic one",
    file: string,
    find: "if (opener === \"'''\" && literal)",
    replace: "if (false)",
    catcher: { test: text, title: multiline },
  },
  {
    id: "three quotes in a row go into a basic string as they are",
    file: string,
    find: '.replace(/""(?=")/gu, \'""\\\\\');',
    replace: ";",
    catcher: { test: text, title: multiline },
  },
  {
    id: "a backslash goes into a basic string as it is",
    file: string,
    find: 'if (char === "\\\\") return "\\\\\\\\";',
    replace: "",
    catcher: { test: text, title: multiline },
  },
  {
    id: "a line the user wrote with an escape is written again without it",
    file: string,
    find: "${spellings.get(index) ?? basicText(text)}",
    replace: "${basicText(text)}",
    catcher: { test: text, title: multiline },
  },
  {
    id: "a multi-line string loses the line break after its opening quotes",
    file: string,
    find: 'const opening = after ?? (lines.length > 1 && lines[0]?.text === "" ? newLine : "");',
    replace: 'const opening = after ?? "";',
    catcher: { test: text, title: multiline },
  },
  {
    id: "the line the closing quotes end is left out of the lines that keep their escapes",
    file: string,
    find: "const written = content.split(newLine);",
    replace: "const written = content.split(newLine).slice(0, -1);",
    catcher: { test: text, title: spelled },
  },
  {
    id: "an unchanged line takes the spelling of the last line that decodes like it",
    file: string,
    find: "const pairs = aligned(\n    decoded,\n    lines.map(({ text }) => text),\n    [],\n  );",
    replace:
      "const pairs = lines\n    .map(({ text }, after) => [decoded.lastIndexOf(text), after] as const)\n    .filter(([before]) => before >= 0);",
    catcher: { test: text, title: spelled },
  },
  {
    id: "a link that appears at an absent pico.toml is replaced by the rename",
    file,
    find: ": (yield* vacant)\n              ? file\n              : undefined;",
    replace: ": file;",
    catcher: { test: written, title: appeared },
  },
  {
    id: "the lines a write ends up changing are not counted toward the cap",
    file: edit,
    find: "if (aligned(old, lines, []) === undefined) return Result.fail(tooMany);",
    replace: "",
    catcher: { test: text, title: counted },
  },
  {
    id: "a new table too long to append goes to toml-patch, which writes it on one line",
    file: edit,
    find: "if (Result.isSuccess(added) || added.failure !== unreadable) return added;",
    replace: "if (Result.isSuccess(added)) return added;",
    catcher: { test: text, title: counted },
  },
  {
    id: "bytes that are not UTF-8 read the same as the text they replace",
    file,
    find: "!now.utf8 ||",
    replace: "",
    catcher: { test: text, title: garbled },
  },
  {
    id: "a file that appears at an absent pico.toml reads as a link to a missing file",
    file,
    find: "if (now.exists) return now;",
    replace: "",
    catcher: { test: written, title: showedUp },
  },
  {
    id: "config_set writes its settings over a value of the plugin that is not a table",
    file: plugin,
    find: "if (current !== undefined && !isTable(current))",
    replace: "if (false)",
    catcher: { test: set, title: nonTable },
  },
  {
    id: "config_set takes null as a TOML value",
    file: "packages/host/src/api/toml-table.ts",
    find: "  Schema.Boolean,\n",
    replace: "  Schema.Boolean,\n  Schema.Null,\n",
    catcher: { test: set, title: rejects },
  },
  {
    id: "a revision is a number on the wire",
    file: "packages/host/src/api/revision.ts",
    find: 'Schema.String.pipe(Schema.brand("Revision"))',
    replace: 'Schema.Finite.pipe(Schema.brand("Revision"))',
    catcher: { test: set, title: stale },
  },
  {
    id: "a write through a dangling pico.toml link says why before what the host left",
    file: "packages/host/src/config-file.ts",
    find: "`nothing was written to ${file}: it links to ${link}, which does not exist; the host left the link as it was`",
    replace:
      "`${file} links to ${link}, which does not exist, so the host left the link as it was`",
    catcher: { test: written, title: dangling },
  },
  {
    id: "a write through a dangling pico.toml link drops that the host left the link",
    file: "packages/host/src/config-file.ts",
    find: "which does not exist; the host left the link as it was`",
    replace: "which does not exist`",
    catcher: { test: written, title: dangling },
  },
  {
    id: "a write to a pico.toml that is not UTF-8 says why before what the host left",
    file: "packages/host/src/config-file.ts",
    find: "`nothing was written to ${file}: it is not UTF-8`",
    replace: "`${file} is not UTF-8, so the host left it as it was`",
    catcher: { test: text, title: latin },
  },
  {
    id: "a write for a plugin that did not load says why before what the host cannot check",
    file: "packages/host/src/known-plugin.ts",
    find: "`the host cannot check the settings of ${id}: it did not load from ${placeOf(plugin.source)}`",
    replace:
      "`${id} did not load from ${placeOf(plugin.source)}, so the host cannot check its settings`",
    catcher: { test: set, title: refused },
  },
  {
    id: "a write toml-patch cannot lay out says what the host left before what was written",
    file: "packages/host/src/config-file.ts",
    find: "`nothing was written to ${file}: ${problem}; edit the file by hand to make this change`",
    replace:
      "`${file}: the host left it as it was, because ${problem}; edit the file by hand to make this change`",
    catcher: { test: text, title: byHand },
  },
];
