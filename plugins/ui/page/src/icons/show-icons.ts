import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Icons } from "@usepico/ui/client";
import { writeIcons } from "./icons.ts";
import { loadedFrom } from "../service/contributions/loaded.ts";
import { Plugins } from "../service/plugins.ts";

export const showIcons = Effect.gen(function* () {
  const { plugins } = yield* Plugins;
  const runIcons = yield* Icons.runner.pipe(
    Effect.provideContext(loadedFrom(plugins, Stream.concat(Stream.succeed([]), Stream.never))),
  );
  yield* Effect.forkScoped(
    Stream.runForEach(runIcons(Stream.succeed(Icons.defaults)), (icons) =>
      Effect.sync(() => writeIcons({ ...Icons.defaults, ...icons })),
    ),
  );
});
