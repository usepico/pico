import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { ActionFailed, ActionName, Actions, Hooks, Paths, Plugin } from "@usepico/kernel-api";
import { FilesUiApi } from "@usepico/files-ui/api";
import { HtmlUiApi } from "@usepico/html-ui/api";
import { Archive, LoopApi } from "@usepico/loop/api";
import { MarkdownUiApi, replyEmbeds } from "@usepico/markdown-ui/api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { UiApi } from "@usepico/ui/api";
import { HtmlApi, PageHash, PageRef, pageEmbedType, pageLimit } from "./api.ts";
import { pagePrompt, pagePromptPriority } from "./text.ts";

const hashOf = (data: Uint8Array) =>
  PageHash.make(new Bun.CryptoHasher("sha256").update(data).digest("hex"));

const isHtml = (file: string) => /\.html?$/iu.test(file);

const gone = (session: SessionId) => ActionFailed.failed(`no session has the id ${session}`);

const isRef = Schema.is(PageRef);

const decodeArchive = Schema.decodeUnknownEffect(Archive);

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

const utf8 = new TextDecoder("utf-8", { fatal: true });

const isUtf8 = (data: Uint8Array) => {
  try {
    utf8.decode(data);
    return true;
  } catch {
    return false;
  }
};

export const html = Plugin.define(HtmlApi, {
  requires: [TranscriptApi, MarkdownUiApi, UiApi, FilesUiApi, HtmlUiApi],
  setup: () =>
    Effect.gen(function* () {
      const root = yield* Paths.data;
      const fs = yield* Effect.provide(FileSystem.FileSystem, BunFileSystem.layer);
      const folderOf = (session: SessionId) => `${root}/${session}`;
      const writes = yield* Semaphore.make(1);
      const store = ({ session, hash, name }: PageRef, data: Uint8Array) =>
        Effect.gen(function* () {
          const folder = `${folderOf(session)}/${hash}`;
          // The temporary file is named by the hash, so that a long page name cannot make it too long.
          const partial = `${folderOf(session)}/${hash}.partial`;
          yield* fs.makeDirectory(folder, { recursive: true });
          yield* fs.writeFile(partial, data);
          yield* fs.rename(partial, `${folder}/${name}`);
        }).pipe(
          Effect.mapError(({ message }) =>
            ActionFailed.failed(`the page could not be stored: ${message}`),
          ),
        );
      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (deleted) =>
          writes.withPermit(
            Effect.as(
              fs.remove(folderOf(deleted.session), { recursive: true, force: true }),
              deleted,
            ),
          ),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.succeed({
            ...request,
            system: [...request.system, { priority: pagePromptPriority, text: pagePrompt }],
          }),
        { stage: "extend" },
      );
      const copy = (file: string, session: SessionId) =>
        Effect.gen(function* () {
          const name = file.slice(file.lastIndexOf("/") + 1);
          if (!isHtml(name)) return undefined;
          const data = yield* Effect.gen(function* () {
            if ((yield* fs.stat(file)).type !== "File") return undefined;
            // One byte past the limit is enough to refuse a file that grew since the stat.
            const bytes = yield* Stream.mkUint8Array(
              fs.stream(file, { bytesToRead: pageLimit + 1 }),
            );
            return bytes.length > pageLimit ? undefined : bytes;
          }).pipe(Effect.orElseSucceed(() => undefined));
          if (data === undefined || !isUtf8(data)) return undefined;
          const ref = { session, hash: hashOf(data), name };
          if (!isRef(ref)) return undefined;
          if (!(yield* lives(session))) return yield* gone(session);
          yield* writes.withPermit(Effect.uninterruptible(store(ref, data)));
          return ref;
        });
      yield* Hooks.on(
        LoopApi.hooks.reply,
        replyEmbeds({
          type: ActionName.make(pageEmbedType),
          homedir: yield* Paths.homedir,
          embed: copy,
        }),
        { stage: "extend" },
      );
      return {
        read: {
          run: (ref) =>
            Effect.gen(function* () {
              const path = `${folderOf(ref.session)}/${ref.hash}/${ref.name}`;
              const data = yield* fs.readFile(path);
              if (hashOf(data) !== ref.hash) return yield* Effect.fail("damaged");
              return { path, text: utf8.decode(data) };
            }).pipe(
              Effect.mapError(() => ActionFailed.failed("the page file is missing or damaged")),
            ),
        },
      };
    }),
});

export default html;
