import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Url from "effect/http/Url";
import * as Result from "effect/Result";
import { FilesApi } from "@usepico/files/api";
import { ActionFailed, Hooks, Paths, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { FetchApi } from "./api.ts";
import { joined } from "./bytes.ts";
import { contentOf } from "./content.ts";
import { converted } from "./convert.ts";
import { download } from "./download.ts";
import { makeDownloads } from "./downloads.ts";

// This file from source, and the one bundle once built; the end of this file makes it a program.
const program = Bun.fileURLToPath(import.meta.url);

const contentAt = (start: URL, raw: boolean) =>
  Effect.gen(function* () {
    const downloaded = yield* download(start);
    const { kind, ending, data } = yield* contentOf(downloaded);
    if (raw || kind === "text" || kind === "bytes")
      return (stem: string) => [{ path: `${stem}${ending}`, data }] as const;
    const { main, whole } = yield* converted(program, kind, start, downloaded.url, data);
    return (stem: string) => {
      const path = `${stem}${kind === "html" ? ".md" : ending}`;
      if (whole === undefined) return [{ path, data: main }] as const;
      const beside = `${stem}.whole.md`;
      const note = `[main content only, about ${whole.keptPercent}% of the page's text; to read the whole page as markdown: ${beside}]\n\n`;
      return [
        { path, data: joined([new TextEncoder().encode(note), main]) },
        { path: beside, data: whole.data },
      ] as const;
    };
  });

export const fetch = Plugin.define(FetchApi, {
  setup: () =>
    Effect.gen(function* () {
      const fs = yield* Effect.provide(FileSystem.FileSystem, BunFileSystem.layer);
      const downloads = yield* makeDownloads(fs, yield* Paths.data);
      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (deleted) => Effect.as(downloads.remove(deleted.session), deleted),
        { stage: "extend" },
      );
      yield* Hooks.on(
        FilesApi.hooks.readers,
        (readers) =>
          Effect.succeed([
            ...readers,
            {
              reads: "http(s) URLs, web pages as markdown",
              read: FetchApi.actions.read.name,
            },
          ]),
        { stage: "extend" },
      );
      return {
        read: {
          run: ({ path, raw, session }) =>
            Effect.gen(function* () {
              if (!/^https?:\/\//iu.test(path)) return null;
              const url = Url.fromString(path);
              if (Result.isFailure(url))
                return yield* ActionFailed.failed(`${path} is not a valid URL.`);
              return { path: yield* downloads.keep(session, contentAt(url.success, raw)) };
            }).pipe(
              Effect.catchTag("Refused", ({ why }) =>
                ActionFailed.failed(`${path} cannot be read: ${why}.`),
              ),
            ),
        },
      };
    }),
});

export default fetch;

if (import.meta.main) void import("./converter/main.ts").then(({ main }) => main());
