import type { EditStore } from "@oh-my-pi/pi-natives";
import { hashlineFormatHeader, hashlineFormatNumberedLines } from "@oh-my-pi/pi-natives";
import * as Effect from "effect/Effect";
import { ActionFailed } from "@pico/kernel-api";
import { outputLimit, readLimit } from "./limits.ts";
import { type Place, resolve, shown } from "./paths.ts";
import { imageFailure, imageOf, unreadable } from "./unreadable.ts";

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
    const image = yield* imageOf(path);
    if (image !== undefined) return yield* imageFailure(input.path, image);
    const tag = store.recordSnapshotFile(path);
    const text = tag === null ? null : store.byHashText(path, tag);
    if (tag === null || text === null) return yield* unreadable(path, input.path);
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
    let fit = 0;
    let size = -1;
    for (const row of rows) {
      size += row.length + 1;
      if (size > outputLimit) break;
      fit++;
    }
    const header = hashlineFormatHeader(shown(place, path), tag);
    if (fit === 0) {
      const length = lines[start - 1]?.length ?? 0;
      const row = rows[0] ?? "";
      const kept = row.slice(0, outputLimit);
      return {
        path,
        tag,
        text: `${header}\n${kept}\n\n[line ${start} cut: ${length - row.length + kept.length} of ${length} characters shown]`,
      };
    }
    const last = start + fit - 1;
    const body = rows.slice(0, fit).join("\n");
    store.recordSeenLinesFromBody(path, tag, body);
    const more =
      last < lines.length
        ? `\n\n[showing lines ${start}-${last} of ${lines.length}; continue with offset=${last + 1}]`
        : "";
    return { path, tag, text: `${header}\n${body}${more}` };
  });
