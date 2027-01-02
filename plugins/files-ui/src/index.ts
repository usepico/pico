import * as Effect from "effect/Effect";
import { ActionFailed, Paths, Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { FilesUiApi } from "./actions.ts";
import { countBreaks } from "./counting/count.ts";
import { listFolder } from "./list.ts";
import { readBytes } from "./read.ts";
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
              try: () => readBytes(home, path, offset ?? 0, length, known),
              catch: (error) =>
                error instanceof ActionFailed ? error : ActionFailed.failed(String(error)),
            }),
        },
        count: {
          run: ({ path, before, part, since }) =>
            Effect.tryPromise({
              try: (signal) => countBreaks(home, path, before, part, since, signal),
              catch: (error) =>
                error instanceof ActionFailed ? error : ActionFailed.failed(String(error)),
            }),
        },
      };
    }),
});

export default filesUi;
