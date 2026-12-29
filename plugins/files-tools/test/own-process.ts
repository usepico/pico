// Runs pico/files-tools on a real kernel in a process of its own, reads PICO_TEST_FILE through
// pico/files-tools/read, and prints the answer and the environment before and after.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import type * as Context from "effect/Context";
import * as Console from "effect/Console";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Kernel from "@usepico/kernel";
import { Actions, Hooks, KernelApi, Plugin, type Uses } from "@usepico/kernel-api";
import { filesTools } from "@usepico/files-tools";
import { FilesToolsApi } from "@usepico/files-tools/api";
import { images } from "@usepico/images";
import { loop } from "@usepico/loop";
import { scriptedModels } from "@usepico/models/testing";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";

const before = { ...Bun.env };
const data = Bun.env.PICO_TEST_DATA_DIR ?? "";

// The paths the kernel hands a plugin whose data is root/name.
const pathsIn = (root: string, name: string) => ({
  data: `${root}/${name}`,
  user: `${root}/user`,
  homedir: `${root}/home`,
});

const CallerApi = Plugin.api("test/caller", {});

const main = Effect.gen(function* () {
  const ready = yield* Deferred.make<Context.Context<Actions | Uses<typeof FilesToolsApi.name>>>();
  const caller = Plugin.define(CallerApi, {
    requires: [FilesToolsApi, KernelApi],
    setup: () =>
      Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.flatMap(Effect.context<Actions | Uses<typeof FilesToolsApi.name>>(), (context) =>
            Deferred.succeed(ready, context),
          ),
        { stage: "extend" },
      ),
  });
  const models = yield* scriptedModels;
  yield* Effect.flatMap(FileSystem.FileSystem, (fs) =>
    fs.makeDirectory(`${data}/transcript`, { recursive: true }),
  ).pipe(Effect.provide(BunFileSystem.layer));
  yield* Layer.build(
    Kernel.layer({
      plugins: [
        { definition: transcript, paths: pathsIn(data, "transcript") },
        { definition: models.definition, paths: pathsIn(data, "models") },
        { definition: loop, paths: pathsIn(data, "loop") },
        { definition: tools, paths: pathsIn(data, "tools") },
        { definition: images, paths: pathsIn(data, "images") },
        { definition: filesTools, paths: pathsIn(data, "files-tools") },
        { definition: caller, paths: pathsIn(data, "caller") },
      ],
    }),
  );
  const context = yield* Deferred.await(ready);
  const read = yield* Actions.call(FilesToolsApi.actions.read, {
    path: Bun.env.PICO_TEST_FILE ?? "",
  }).pipe(Effect.provideContext(context));
  const printed = yield* Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))({
    read,
    before,
    after: { ...Bun.env },
  });
  yield* Console.log(printed);
}).pipe(Effect.scoped);

await Effect.runPromise(main);
