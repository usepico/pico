import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { ActionFailed, Hooks, Plugin } from "@usepico/kernel-api";
import { Sha256, UiApi } from "./api.ts";

const readBundles = (unreadable: Map<string, string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const entries = yield* Hooks.run(UiApi.hooks.bundles, []);
    const read = yield* Effect.forEach(entries, ({ plugin, file }) =>
      fs.readFile(file).pipe(
        Effect.map((bytes) => {
          unreadable.delete(file);
          return [
            {
              plugin,
              bytes,
              sha256: Sha256.make(new Bun.CryptoHasher("sha256").update(bytes).digest("hex")),
            },
          ];
        }),
        Effect.catch((error) => {
          const warning = `unable to access '${file}': ${error.reason._tag}; leaving out the bundle of ${plugin}`;
          if (unreadable.get(file) === warning) return Effect.succeed([]);
          unreadable.set(file, warning);
          return Effect.as(Effect.logWarning(warning), []);
        }),
      ),
    );
    return read.flat();
  }).pipe(Effect.provide(BunFileSystem.layer));

export const ui = Plugin.define(UiApi, {
  setup: () =>
    Effect.sync(() => {
      const bundles = readBundles(new Map());
      return {
        list: {
          run: () =>
            Effect.map(bundles, (read) => read.map(({ plugin, sha256 }) => ({ plugin, sha256 }))),
        },
        source: {
          run: ({ sha256 }) =>
            Effect.flatMap(bundles, (read) => {
              const found = read.find((bundle) => bundle.sha256 === sha256);
              return found === undefined
                ? Effect.fail(ActionFailed.failed(`no such bundle: ${sha256}`))
                : Effect.succeed(new TextDecoder("utf-8", { ignoreBOM: true }).decode(found.bytes));
            }),
        },
      };
    }),
});

export default ui;
