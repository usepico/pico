import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";
import { ImagesApi, sourceLimit } from "@usepico/images/api";
import { Actions } from "@usepico/kernel-api";
import type { SessionId } from "@usepico/transcript/api";
import { brokenImage } from "./unreadable.ts";

interface Size {
  readonly width: number;
  readonly height: number;
}

const factor = (source: number, shown: number) => String(Number((source / shown).toPrecision(3)));

export const imageText = (format: string, shown: Size, source: Size | undefined) => {
  if (source === undefined) return `${format} image, ${shown.width}x${shown.height}`;
  const x = factor(source.width, shown.width);
  const y = factor(source.height, shown.height);
  const by = x === y ? `coordinates by ${x}` : `x by ${x} and y by ${y}`;
  return `${format} image, ${source.width}x${source.height}, shown at ${shown.width}x${shown.height}. Multiply ${by} to map to the original.`;
};

// One byte past the limit is enough for pico/images/add to refuse the file as too large.
const bytesOf = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) =>
    Stream.mkUint8Array(fs.stream(path, { bytesToRead: sourceLimit + 1 })),
  );

export const readImage = (session: SessionId, path: string, given: string, format: string) =>
  Effect.gen(function* () {
    const data = yield* bytesOf(path);
    const { source, ...image } = yield* Actions.call(ImagesApi.actions.add, { session, data });
    return { path, text: imageText(format, image, source), images: [image] };
  }).pipe(Effect.mapError(({ message }) => brokenImage(given, message)));
