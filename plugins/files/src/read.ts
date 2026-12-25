import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import { ActionFailed } from "@usepico/kernel-api";
import type { SessionId } from "@usepico/transcript/api";
import { outputLimit, readLimit } from "./limits.ts";
import { natives } from "./natives.ts";
import { type Place, shown } from "./paths.ts";
import { onDisk, type Reads } from "./reads.ts";
import { openedSource } from "./source.ts";
import { kindOf, unreadable } from "./unreadable.ts";
import { largeFile, statTag, streamWindow, textWindow, type Window } from "./window.ts";

export interface ReadInput {
  readonly path: string;
  readonly offset?: number;
  readonly limit?: number;
  readonly raw: boolean;
}

const page = (header: string, start: number, window: Window, copy: string | undefined) => {
  const { lines, total, more } = window;
  const rows = natives().hashlineFormatNumberedLines(lines.join("\n"), start).split("\n");
  const room = outputLimit - header.length - 1;
  const fitting = (budget: number) => {
    let fit = 0;
    let size = -1;
    for (const row of rows) {
      size += row.length + 1;
      if (size > budget) break;
      fit++;
    }
    return fit;
  };
  const search = copy === undefined ? "" : `\n[to search all of it: ${copy}]`;
  const hint = (from: number, to: number) =>
    `\n\n[showing lines ${from}-${to}${total === undefined ? "" : ` of ${total}`}; continue with offset=${to + 1}]${search}`;
  const whole = fitting(room);
  const fit =
    whole === rows.length && !more
      ? whole
      : fitting(room - hint(start, total ?? start - 1 + rows.length).length);
  if (fit === 0) {
    const length = window.firstLength;
    const row = rows[0] ?? "";
    const prefix = row.length - (lines[0]?.length ?? 0);
    const note = (kept: number) =>
      `\n\n[line ${start} cut: ${kept - prefix} of ${length} characters shown${rows.length > 1 || more ? `; continue with offset=${start + 1}` : ""}]${search}`;
    const kept = row.slice(0, room - note(row.length).length);
    return { text: `${header}\n${kept}${note(kept.length)}`, body: undefined };
  }
  const last = start + fit - 1;
  const body = rows.slice(0, fit).join("\n");
  const rest = fit < rows.length || more ? hint(start, last) : "";
  return { text: `${header}\n${body}${rest}`, body };
};

const opened = (path: string, given: string, start: number, limit: number) =>
  Effect.gen(function* () {
    if ((yield* kindOf(path)) !== "file") return yield* unreadable(path, given);
    const disk = onDisk(path);
    if (disk !== undefined && disk.text !== null) {
      if (disk.text.includes("\u0000")) return yield* unreadable(path, given);
      return { tag: disk.tag, text: disk.text, windowed: textWindow(disk.text, start, limit) };
    }
    const large = yield* largeFile(path);
    if (large === undefined) return yield* unreadable(path, given);
    const windowed = yield* streamWindow(path, start, limit).pipe(
      Effect.catch(() => unreadable(path, given)),
    );
    return { tag: disk?.tag ?? statTag(large), text: null, windowed };
  });

export const read = (
  place: Place,
  { store, asks }: Reads,
  session: SessionId | undefined,
  input: ReadInput,
) =>
  Effect.gen(function* () {
    const start = input.offset ?? 1;
    const limit = Math.min(input.limit ?? readLimit, readLimit);
    const source = yield* openedSource(place, asks, session, input, (file) =>
      opened(file, input.path, start, limit),
    );
    if (source._tag === "Images") {
      const { path, text, images } = source;
      return { path, text, images };
    }
    const { file } = source;
    const { tag, text, windowed } = source.opened;
    if ("pastEnd" in windowed)
      return yield* ActionFailed.failed(
        `offset ${start} is past the end of ${input.path} (${windowed.pastEnd} lines)`,
      );
    if (source._tag === "Copy")
      return {
        path: source.path,
        text: page(`[${input.path}]`, start, windowed.window, file).text,
      };
    const shownPage = page(
      natives().hashlineFormatHeader(shown(place, file), tag),
      start,
      windowed.window,
      undefined,
    );
    if (text !== null) {
      store.recordSnapshot(file, text);
      if (shownPage.body !== undefined) store.recordSeenLinesFromBody(file, tag, shownPage.body);
    }
    return { path: file, tag, text: shownPage.text };
  }).pipe(Effect.provide(BunFileSystem.layer));
