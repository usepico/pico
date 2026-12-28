import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ActionFailed } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";
import { type ImagesApi, sourceLimit } from "./api.ts";
import type { Size } from "./fit.ts";
import { imageFormat, signatureLength } from "./format.ts";

type AddOutput = typeof ImagesApi.actions.add.output.Type;

const factor = (source: number, shown: number) => String(Number((source / shown).toPrecision(3)));

const imageText = (format: string, shown: Size, source: Size | undefined) => {
  if (source === undefined) return `${format} image, ${shown.width}x${shown.height}`;
  const x = factor(source.width, shown.width);
  const y = factor(source.height, shown.height);
  const by = x === y ? `coordinates by ${x}` : `x by ${x} and y by ${y}`;
  return `${format} image, ${source.width}x${source.height}, shown at ${shown.width}x${shown.height}. Multiply ${by} to map to the original.`;
};

const isSessionId = Schema.is(SessionId);

const formatOf = (fs: FileSystem.FileSystem, path: string) =>
  Effect.gen(function* () {
    if ((yield* fs.stat(path)).type !== "File") return undefined;
    const file = yield* fs.open(path);
    return imageFormat(
      Option.getOrElse(yield* file.readAlloc(signatureLength), () => new Uint8Array()),
    );
  }).pipe(
    Effect.scoped,
    Effect.orElseSucceed(() => undefined),
  );

export const readFile = Effect.fnUntraced(function* <E extends { readonly message: string }, R>(
  fs: FileSystem.FileSystem,
  add: (session: SessionId, data: Uint8Array) => Effect.Effect<AddOutput, E, R>,
  path: string,
  session: string | undefined,
) {
  const format = path.startsWith("/") ? yield* formatOf(fs, path) : undefined;
  if (format === undefined) return null;
  if (!isSessionId(session))
    return yield* ActionFailed.failed(`${path} cannot be read as text: it is a ${format} image.`);
  return yield* Effect.gen(function* () {
    // One byte past the limit is enough for add to refuse the file as too large.
    const data = yield* Stream.mkUint8Array(fs.stream(path, { bytesToRead: sourceLimit + 1 }));
    const { source, ...image } = yield* add(session, data);
    return { text: imageText(format, image, source), images: [image] };
  }).pipe(
    Effect.mapError(({ message }) =>
      ActionFailed.failed(`${path} cannot be read as an image: ${message}.`),
    ),
  );
});
