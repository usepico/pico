import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Semaphore from "effect/Semaphore";
import { FilesApi } from "@usepico/files/api";
import { ActionFailed, Hooks, Paths, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import type { SessionId } from "@usepico/transcript/api";
import { ImageHash, type ImageRef, ImagesApi } from "./api.ts";
import { fitted } from "./fit.ts";
import { readFile } from "./read-file.ts";
import { copyReplyImages } from "./reply-images.ts";

const hashOf = (data: Uint8Array) =>
  ImageHash.make(new Bun.CryptoHasher("sha256").update(data).digest("hex"));

export const images = Plugin.define(ImagesApi, {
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
            const { image, source } = yield* fitted(data);
            const { mime, width, height } = image;
            const ref = { session, hash: hashOf(image.data), mime, width, height };
            yield* writes.withPermit(
              Effect.uninterruptible(
                Effect.suspend(() =>
                  adds.has(adding)
                    ? store(ref, image.data)
                    : ActionFailed.failed("the image was not stored: its session was deleted"),
                ),
              ),
            );
            return width === source.width && height === source.height ? ref : { ...ref, source };
          }).pipe(Effect.ensuring(Effect.sync(() => adds.delete(adding))));
        });
      yield* Hooks.on(
        FilesApi.hooks.readers,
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
        copyReplyImages(yield* Paths.homedir, (path, session) => readFile(fs, add, path, session)),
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
