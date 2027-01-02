import * as Schema from "effect/Schema";
import type * as Renderer from "effect/ui/Renderer";
import * as UiSchema from "effect/ui/UiSchema";
import { ContentHash, type Line } from "../../schemas.ts";
import type { ContentEvent, FileOf } from "../../viewer-kit.ts";
import { firstNumber, Part } from "./part.ts";

export interface TextShown {
  readonly file: FileOf;
  readonly text: string;
  readonly truncated: boolean;
  readonly line: Line | undefined;
  // How far the reader left the file scrolled, in pixels, for a view that scrolls within itself. The element
  // around a view that does not restores it without the view.
  readonly top: number;
  readonly anchor: Renderer.Ref<HTMLDivElement>;
  // Set instead of text when the end of a large file is shown: its blocks of whole lines, and the width of
  // the column of line numbers, which are blank until they are known.
  readonly tail: TailShown | undefined;
}

export interface TailShown {
  readonly blocks: ReadonlyArray<{
    readonly offset: number;
    readonly text: string;
    readonly lines: number;
    readonly first: number | null;
  }>;
  readonly digits: number;
}

export const Message = UiSchema.TaggedEnum({
  Reading: {},
  Loaded: {
    path: Schema.String,
    data: Schema.Uint8Array,
    hash: ContentHash,
    offset: Schema.Int,
    joined: Schema.Boolean,
    reading: Schema.Literals(["text", "bytes", "tail"]),
  },
  Offline: {},
  Failed: { message: Schema.String },
  Aimed: {},
  Placed: {
    top: Schema.NullOr(Schema.Finite),
    end: Schema.Boolean,
    tail: Schema.NullOr(Schema.Int),
  },
  // The reader got to the bottom of the view, or left it.
  Reached: { at: Schema.Boolean },
  Pressed: { id: Schema.String },
  Counted: { offset: Schema.Int, hash: ContentHash, from: Schema.Int, breaks: Schema.Int },
  Recount: {},
});

const decoder = new TextDecoder();

// A cut file may end in the middle of a character, which is left out.
export const decoded = (bytes: Uint8Array, cut: boolean) => {
  let end = bytes.length;
  if (cut) {
    let back = 0;
    while (back < 3 && end - back > 0 && ((bytes[end - back - 1] ?? 0) & 0xc0) === 0x80) back++;
    const lead = bytes[end - back - 1] ?? 0;
    const need = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
    if (need > back + 1) end -= back + 1;
  }
  return decoder.decode(bytes.subarray(0, end));
};

export const heard = (event: typeof ContentEvent.Type, path: string) => {
  switch (event._tag) {
    case "Reading":
      return Message.Reading();
    case "Got":
      return event.file.path === path
        ? Message.Loaded({
            path,
            data: event.data,
            hash: event.hash,
            offset: event.offset,
            joined: event.joined,
            reading: event.reading,
          })
        : undefined;
    case "Pressed":
      return Message.Pressed({ id: event.id });
    case "Counted":
      return Message.Counted(event);
    case "Offline":
      return Message.Offline();
    case "Failed":
      return Message.Failed({ message: event.message });
  }
};

export const keyOf = (line: Line | undefined) =>
  line === undefined ? "" : `${line.from}-${line.to}`;

// A link that was clicked, or a file with no place kept, goes to its line; a kept place wins over the line
// that a reloaded tab still has in its props.
export const goes = (arrivals: number | undefined, placed: number | null) =>
  (arrivals ?? 0) > 0 || placed === null;

const digitsOf = (count: number) => String(Math.max(count, 1)).length;

// Whether a part of the file still is a true view of it: the file has not become shorter than the part, and
// a part with no text is not what a file that holds bytes past its start is.
export const livePart = (part: Part | null, path: string, size: number) =>
  part !== null &&
  part.path === path &&
  size >= part.end &&
  (part.blocks.length > 0 || size <= part.start)
    ? part
    : null;

// The blocks of a part with the number of each one's first line, which is null until it is counted.
export const tailShown = (part: Part): TailShown => {
  let at = firstNumber(part);
  return {
    blocks: part.blocks.map((block) => {
      const numbered = { ...block, first: at };
      if (at !== null) at += block.lines;
      return numbered;
    }),
    digits: digitsOf(part.end),
  };
};
