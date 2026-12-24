import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import type { EditStore } from "@oh-my-pi/pi-natives";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ActionFailed } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";
import { outputLimit, readLimit } from "./limits.ts";
import { readImage } from "./image.ts";
import { natives } from "./natives.ts";
import { type Place, resolve, shown } from "./paths.ts";
import { onDisk } from "./reads.ts";
import { imageFailure, imageOf, kindOf, unreadable } from "./unreadable.ts";
import { largeFile, statTag, streamWindow, textWindow, type Window } from "./window.ts";

export interface ReadInput {
  readonly path: string;
  readonly offset?: number;
  readonly limit?: number;
}

const page = (header: string, start: number, window: Window) => {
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
  const hint = (from: number, to: number) =>
    `\n\n[showing lines ${from}-${to}${total === undefined ? "" : ` of ${total}`}; continue with offset=${to + 1}]`;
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
      `\n\n[line ${start} cut: ${kept - prefix} of ${length} characters shown${rows.length > 1 || more ? `; continue with offset=${start + 1}` : ""}]`;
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

const isSessionId = Schema.is(SessionId);

export const read = (
  place: Place,
  store: EditStore,
  session: string | undefined,
  input: ReadInput,
) =>
  Effect.gen(function* () {
    const path = yield* resolve(place, input.path);
    if ((yield* kindOf(path)) !== "file") return yield* unreadable(path, input.path);
    const image = yield* imageOf(path);
    if (image !== undefined)
      return isSessionId(session)
        ? yield* readImage(session, path, input.path, image)
        : yield* imageFailure(input.path, image);
    const start = input.offset ?? 1;
    const limit = Math.min(input.limit ?? readLimit, readLimit);
    const { tag, text, windowed } = yield* opened(path, input.path, start, limit);
    if ("pastEnd" in windowed)
      return yield* ActionFailed.failed(
        `offset ${start} is past the end of ${input.path} (${windowed.pastEnd} lines)`,
      );
    const shownPage = page(
      natives().hashlineFormatHeader(shown(place, path), tag),
      start,
      windowed.window,
    );
    if (text !== null) {
      store.recordSnapshot(path, text);
      if (shownPage.body !== undefined) store.recordSeenLinesFromBody(path, tag, shownPage.body);
    }
    return { path, tag, text: shownPage.text };
  }).pipe(Effect.provide(BunFileSystem.layer));
