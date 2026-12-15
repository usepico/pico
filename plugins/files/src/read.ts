import type { EditStore } from "@oh-my-pi/pi-natives";
import { hashlineFormatHeader, hashlineFormatNumberedLines } from "@oh-my-pi/pi-natives";
import * as Effect from "effect/Effect";
import { ActionFailed } from "@pico/kernel-api";
import { outputLimit, readLimit } from "./limits.ts";
import { type Place, resolve, shown } from "./paths.ts";
import { onDisk } from "./reads.ts";
import { imageFailure, imageOf, kindOf, unreadable } from "./unreadable.ts";

export const fileLines = (text: string) =>
  (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");

export interface ReadInput {
  readonly path: string;
  readonly offset?: number;
  readonly limit?: number;
}

export const read = (place: Place, store: EditStore, input: ReadInput) =>
  Effect.gen(function* () {
    const path = yield* resolve(place, input.path);
    if ((yield* kindOf(path)) !== "file") return yield* unreadable(path, input.path);
    const image = yield* imageOf(path);
    if (image !== undefined) return yield* imageFailure(input.path, image);
    const disk = onDisk(path);
    if (disk === undefined || disk.text === null || disk.text.includes("\u0000"))
      return yield* unreadable(path, input.path);
    const { tag, text } = disk;
    const lines = fileLines(text);
    const start = input.offset ?? 1;
    if (start > lines.length)
      return yield* ActionFailed.failed(
        `offset ${start} is past the end of ${input.path} (${lines.length} lines)`,
      );
    const end = Math.min(lines.length, start - 1 + Math.min(input.limit ?? readLimit, readLimit));
    const rows = hashlineFormatNumberedLines(lines.slice(start - 1, end).join("\n"), start).split(
      "\n",
    );
    const header = hashlineFormatHeader(shown(place, path), tag);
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
      `\n\n[showing lines ${from}-${to} of ${lines.length}; continue with offset=${to + 1}]`;
    const whole = fitting(room);
    const fit =
      whole === rows.length && end === lines.length
        ? whole
        : fitting(room - hint(start, lines.length).length);
    if (fit === 0) {
      const length = lines[start - 1]?.length ?? 0;
      const row = rows[0] ?? "";
      const note = (kept: number) =>
        `\n\n[line ${start} cut: ${length - row.length + kept} of ${length} characters shown${start < lines.length ? `; continue with offset=${start + 1}` : ""}]`;
      const kept = row.slice(0, room - note(row.length).length);
      store.recordSnapshot(path, text);
      return { path, tag, text: `${header}\n${kept}${note(kept.length)}` };
    }
    const last = start + fit - 1;
    const body = rows.slice(0, fit).join("\n");
    store.recordSnapshot(path, text);
    store.recordSeenLinesFromBody(path, tag, body);
    const more = last < lines.length ? hint(start, last) : "";
    return { path, tag, text: `${header}\n${body}${more}` };
  });
