import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { ActionFailed, Hooks, Plugin } from "@usepico/kernel-api";
import { Sha256, UiApi } from "./api.ts";

const readBundles = (warn: (warning: string) => Effect.Effect<void>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const entries = yield* Hooks.run(UiApi.hooks.bundles, []);
    const read = yield* Effect.forEach(entries, ({ plugin, file }) =>
      fs.readFile(file).pipe(
        Effect.map((bytes) => [
          {
            plugin,
            bytes,
            sha256: Sha256.make(new Bun.CryptoHasher("sha256").update(bytes).digest("hex")),
          },
        ]),
        Effect.catch((error) =>
          Effect.as(
            warn(
              `unable to access '${file}': ${error.reason._tag}; leaving out the bundle of ${plugin}`,
            ),
            [],
          ),
        ),
      ),
    );
    return read.flat();
  }).pipe(Effect.provide(BunFileSystem.layer));

export const ui = Plugin.define(UiApi, {
  setup: () =>
    Effect.sync(() => {
      const warned = new Set<string>();
      const bundles = readBundles((warning) =>
        Effect.suspend(() => {
          if (warned.has(warning)) return Effect.void;
          warned.add(warning);
          return Effect.logWarning(warning);
        }),
      );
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
                ? Effect.fail(ActionFailed.failed(`no bundle has the sha256 ${sha256}`))
                : Effect.succeed(new TextDecoder().decode(found.bytes));
            }),
        },
      };
    }),
});

export default ui;
