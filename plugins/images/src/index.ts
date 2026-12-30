import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { FilesToolsApi } from "@usepico/files-tools/api";
import { ActionFailed, ActionName, Actions, Hooks, Paths, Plugin } from "@usepico/kernel-api";
import { Archive, LoopApi } from "@usepico/loop/api";
import { replyEmbeds } from "@usepico/markdown-ui/api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { ImageHash, type ImageRef, ImagesApi, imageEmbedType } from "./api.ts";

import { fitted } from "./fit.ts";
import { readFile } from "./read-file.ts";
import { downloadPicture } from "./web-picture.ts";

type AddOutput = typeof ImagesApi.actions.add.output.Type;

const hashOf = (data: Uint8Array) =>
  ImageHash.make(new Bun.CryptoHasher("sha256").update(data).digest("hex"));

const gone = (session: SessionId) => ActionFailed.failed(`no session has the id ${session}`);

const decodeArchive = Schema.decodeUnknownEffect(Archive);

// The archive entry is read before the session: a delete that finishes between the two reads leaves
// no session, and one that marks after the first read is caught by the add's place in adds.
const lives = (session: SessionId) =>
  Effect.gen(function* () {
    const {
      entries: [mark],
    } = yield* Actions.call(TranscriptApi.actions.read, {
      session,
      where: { _tag: "In", field: "kind", values: ["archive"] },
      order: "desc",
      limit: 1,
    });
    if (mark !== undefined && (yield* Effect.orDie(decodeArchive(mark.data))).deleting === true)
      return false;
    return (yield* Actions.call(TranscriptApi.actions.session, { session })) !== null;
  });

export const images = Plugin.define(ImagesApi, {
  requires: [TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      const root = yield* Paths.data;
      const fs = yield* Effect.provide(FileSystem.FileSystem, BunFileSystem.layer);
      const folderOf = (session: SessionId) => `${root}/${session}`;
      const writes = yield* Semaphore.make(1);
      // The adds still at work. A delete of their session takes them out, so that none of them
      // makes the folder again after it.
      const adds = new Set<{ readonly session: SessionId }>();
      const store = ({ session, hash }: ImageRef, data: Uint8Array) =>
        Effect.gen(function* () {
          const file = `${folderOf(session)}/${hash}`;
          yield* fs.makeDirectory(folderOf(session), { recursive: true });
          yield* fs.writeFile(`${file}.partial`, data);
          yield* fs.rename(`${file}.partial`, file);
        }).pipe(
          Effect.mapError(({ message }) =>
            ActionFailed.failed(`the image could not be stored: ${message}`),
          ),
        );
      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (deleted) =>
          writes.withPermit(
            Effect.suspend(() => {
              for (const add of adds) if (add.session === deleted.session) adds.delete(add);
              return Effect.as(
                fs.remove(folderOf(deleted.session), { recursive: true, force: true }),
                deleted,
              );
            }),
          ),
        { stage: "extend" },
      );
      const add = (session: SessionId, data: Uint8Array) =>
        Effect.suspend(() => {
          const adding = { session };
          adds.add(adding);
          return Effect.gen(function* () {
            if (!(yield* lives(session))) return yield* gone(session);
            const { image, source } = yield* fitted(data);
            const { mime, width, height } = image;
            const ref = { session, hash: hashOf(image.data), mime, width, height };
            yield* writes.withPermit(
              Effect.uninterruptible(
                Effect.suspend(() => (adds.has(adding) ? store(ref, image.data) : gone(session))),
              ),
            );
            return width === source.width && height === source.height ? ref : { ...ref, source };
          }).pipe(Effect.ensuring(Effect.sync(() => adds.delete(adding))));
        });
      yield* Hooks.on(
        FilesToolsApi.hooks.readers,
        (readers) =>
          Effect.succeed([
            ...readers,
            {
              reads: "PNG, JPEG, GIF and WebP images, shown as images",
              read: ImagesApi.actions["read-file"].name,
            },
          ]),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks.reply,
        replyEmbeds({
          type: ActionName.make(imageEmbedType),
          homedir: yield* Paths.homedir,
          embed: (file, session) =>
            Effect.map(readFile(fs, add, file, session), (read) => read?.images[0]),
          web: (url, session) =>
            Effect.gen(function* () {
              const data = yield* downloadPicture(url);
              if (data === undefined) return undefined;
              const added: AddOutput = yield* add(session, data);
              const { source: _, ...image } = added;
              return image;
            }),
        }),
        { stage: "extend" },
      );
      return {
        add: { run: ({ session, data }) => add(session, data) },
        read: {
          run: ({ session, hash }) =>
            Effect.gen(function* () {
              const data = yield* fs.readFile(`${folderOf(session)}/${hash}`);
              if (hashOf(data) !== hash) return yield* Effect.fail("damaged");
              return { mime: data[0] === 0x89 ? "image/png" : "image/jpeg", data } as const;
            }).pipe(
              Effect.mapError(() => ActionFailed.failed("the image file is missing or damaged")),
            ),
        },
        "read-file": { run: ({ path, session }) => readFile(fs, add, path, session) },
      };
    }),
});

export default images;
