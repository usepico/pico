import * as Schema from "effect/Schema";

export const readLimit = 20 * 1024 * 1024;
export const textLimit = 1024 * 1024;
export const listLimit = 5000;

export const ContentHash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)).pipe(
  Schema.brand("ContentHash"),
);
export type ContentHash = typeof ContentHash.Type;

export const FileDescription = Schema.Union([
  Schema.Struct({ kind: Schema.tag("directory"), path: Schema.String }),
  Schema.Struct({
    kind: Schema.tag("file"),
    path: Schema.String,
    size: Schema.Finite,
    mtime: Schema.Finite,
    version: Schema.String,
    content: Schema.Literals(["text", "image", "binary"]),
  }),
]);
export type FileDescription = typeof FileDescription.Type;

export const FileState = Schema.Union([
  Schema.Struct({ _tag: Schema.tag("Found"), file: FileDescription }),
  Schema.Struct({ _tag: Schema.tag("Missing") }),
  Schema.Struct({ _tag: Schema.tag("Unreadable"), reason: Schema.String }),
]);
export type FileState = typeof FileState.Type;

export const Entry = Schema.Struct({
  name: Schema.String,
  kind: Schema.Literals(["file", "directory"]),
  size: Schema.Finite,
  mtime: Schema.Finite,
});
export type Entry = typeof Entry.Type;

export const Listing = Schema.Struct({
  entries: Schema.Array(Entry),
  truncated: Schema.Boolean,
});
export type Listing = typeof Listing.Type;

export const Line = Schema.Struct({ from: Schema.Int, to: Schema.Int });
export type Line = typeof Line.Type;

export const FileViewProps = Schema.Struct({
  file: FileDescription,
  line: Schema.optionalKey(Line),
  // The view's type, which tags the place a tab keeps for it, so that no other view of the file reads it.
  viewer: Schema.optionalKey(Schema.String),
  // How many times a click on a link to the line has reached the tab. The view goes to the line for the
  // first click and for each later one; a tab that has no click and has a kept place shows that place.
  arrivals: Schema.optionalKey(Schema.Int),
});

export const FileOnDisk = FileViewProps.fields.file.members[1];
