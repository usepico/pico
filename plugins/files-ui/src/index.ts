import * as Effect from "effect/Effect";
import { ActionFailed, Paths, Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { FilesUiApi } from "./actions.ts";
import { listFolder } from "./list.ts";
import { readBytes } from "./read.ts";
import { ContentHash } from "./schemas.ts";
import { watchPath } from "./watch.ts";

export const filesUi = Plugin.define(FilesUiApi, {
  requires: [UiApi],
  setup: () =>
    Effect.gen(function* () {
      const home = yield* Paths.homedir;
      return {
        watch: { run: ({ path }) => Effect.succeed(watchPath(home, path)) },
        list: { run: ({ path }) => Effect.succeed(listFolder(home, path)) },
        read: {
          run: ({ path, offset, length, known }) =>
            Effect.tryPromise({
              try: () => readBytes(home, path, offset ?? 0, length),
              catch: (error) =>
                error instanceof ActionFailed ? error : ActionFailed.failed(String(error)),
            }).pipe(
              Effect.map((data) => {
                const hash = ContentHash.make(
                  new Bun.CryptoHasher("sha256").update(data).digest("hex"),
                );
                return hash === known ? { hash } : { hash, data };
              }),
            ),
        },
      };
    }),
});

export default filesUi;
