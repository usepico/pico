import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { ActionFailed, Hooks, Plugin } from "@usepico/kernel-api";
import { Sha256, UiApi } from "./api.ts";

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const readBundles = (unreadable: Map<string, string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const entries = yield* Hooks.run(UiApi.hooks.bundles, [], { plugins: "all" });
    const read = yield* Effect.forEach(entries, ({ plugin, file }) => {
      const key = `${plugin}\0${file}`;
      return fs.readFile(file).pipe(
        Effect.mapError((error) => `unable to access '${file}': ${error.reason._tag}`),
        Effect.flatMap((bytes) =>
          Effect.try({
            try: () => ({ bytes, text: utf8.decode(bytes) }),
            catch: () => `unable to read '${file}': stream did not contain valid UTF-8`,
          }),
        ),
        Effect.map(({ bytes, text }) => {
          unreadable.delete(key);
          return [
            {
              plugin,
              text,
              sha256: Sha256.make(new Bun.CryptoHasher("sha256").update(bytes).digest("hex")),
            },
          ];
        }),
        Effect.catch((reason) => {
          const warning = `${reason}; leaving out the bundle of ${plugin}`;
          if (unreadable.get(key) === warning) return Effect.succeed([]);
          unreadable.set(key, warning);
          return Effect.as(Effect.logWarning(warning), []);
        }),
      );
    });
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
                : Effect.succeed(found.text);
            }),
        },
      };
    }),
});

export default ui;
