import * as Schema from "effect/Schema";

export const readLimit = 20 * 1024 * 1024;
export const textLimit = 1024 * 1024;
export const listLimit = 5000;

export const ContentHash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)).pipe(
  Schema.brand("ContentHash"),
);
export type ContentHash = typeof ContentHash.Type;

export const HeldBytes = Schema.Struct({
  hash: ContentHash,
  length: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type HeldBytes = typeof HeldBytes.Type;

// The member that holds data comes first: a union decodes to the first member that fits, and one that has
// only hash would drop from and data.
export const ReadAnswer = Schema.Union([
  Schema.Struct({
    hash: ContentHash,
    from: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    data: Schema.Uint8ArrayFromBase64,
  }),
  Schema.Struct({ hash: ContentHash }),
]);
export type ReadAnswer = typeof ReadAnswer.Type;

export const CountAnswer = Schema.Union([
  Schema.Struct({
    from: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    breaks: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
  Schema.Struct({ changed: Schema.Literal(true) }),
]);
export type CountAnswer = typeof CountAnswer.Type;

export const Dimensions = Schema.Struct({
  width: Schema.Finite.check(Schema.isGreaterThan(0)),
  height: Schema.Finite.check(Schema.isGreaterThan(0)),
});
export type Dimensions = typeof Dimensions.Type;

export const FileDescription = Schema.Union([
  Schema.Struct({ kind: Schema.tag("directory"), path: Schema.String }),
  Schema.Struct({
    kind: Schema.tag("file"),
    path: Schema.String,
    size: Schema.Finite,
    mtime: Schema.Finite,
    version: Schema.String,
    content: Schema.Literals(["text", "image", "binary"]),
    dimensions: Schema.optionalKey(Dimensions),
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

// The place inside a FilePage tab that a request to open it names, as Layout.open's at and a link's target give it.
export const FileAt = Schema.Struct({ line: Line });

export const FileViewProps = Schema.Struct({
  file: FileDescription,
  line: Schema.optionalKey(Line),
  // The view's type, which tags the place a tab keeps for it, so that no other view of the file reads it.
  viewer: Schema.optionalKey(Schema.String),
  // How many requests for the line have reached this view since it was shown: it goes to the line for each,
  // and for none it shows the place its reader left, else the line.
  arrivals: Schema.optionalKey(Schema.Int),
});

export const FileOnDisk = FileViewProps.fields.file.members[1];
