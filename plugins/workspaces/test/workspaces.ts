import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as Schema from "effect/Schema";
import { type Script, withKernel } from "@usepico/kernel/testing";
import { Actions, Hooks, Kernel as KernelService, type Uses } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { LoopApi } from "@usepico/loop/api";
import { scriptedModels } from "@usepico/models/testing";
import { seedSettings, settingsMount } from "@usepico/settings/testing";
import { tools } from "@usepico/tools";
import { ToolsApi } from "@usepico/tools/api";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";
import { workspaces } from "@usepico/workspaces";
import { WorkspacesApi } from "@usepico/workspaces/api";

export { tempDir } from "@usepico/kernel/testing";
export { fable } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const S3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TT");

export const isDirectory = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return (yield* fs.stat(path)).type === "Directory";
  }).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orElseSucceed(() => false),
  );

export const writeFile = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.writeFileString(path, "")).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

type SystemPart = (typeof LoopApi.hooks.request.value.Type)["system"][number];

export interface Seen {
  readonly systems: Array<ReadonlyArray<SystemPart>>;
  readonly offered: Array<(typeof ToolsApi.hooks)["session-tools"]["value"]["Type"]>;
}

export interface Settings {
  readonly tools?: boolean;
}

export const asUi = <A>(
  dir: string,
  script: (seen: Seen) => Script<A>,
  settings: Settings = {},
  more: Effect.Effect<void, never, Hooks | Uses<string>> = Effect.void,
) =>
  Effect.gen(function* () {
    if (settings.tools !== undefined)
      yield* seedSettings(`${dir}/settings`, { "pico/workspaces/tools": settings.tools });
    const models = yield* scriptedModels;
    const seen: Seen = { systems: [], offered: [] };
    return yield* withKernel(
      [
        ["transcript", transcript],
        ["models", models.definition],
        ["loop", loop],
        ["tools", tools],
        settingsMount,
        ["workspaces", workspaces],
      ],
      script(seen),
      {
        dir,
        handlers: Effect.andThen(
          Hooks.on(
            LoopApi.hooks.request,
            (request) =>
              Effect.sync(() => {
                seen.systems.push(request.system);
                return request;
              }),
            { stage: "filter" },
          ),
          Hooks.on(
            ToolsApi.hooks["session-tools"],
            (offered) =>
              Effect.sync(() => {
                seen.offered.push(offered);
                return offered;
              }),
            { stage: "filter" },
          ),
        ).pipe(Effect.andThen(more)),
      },
    );
  });

export const create = (name: string, projects: ReadonlyArray<string>) =>
  Effect.map(Actions.call(WorkspacesApi.actions.create, { name, projects }), ({ id }) => id);

export const list = (archived?: boolean) =>
  Actions.call(WorkspacesApi.actions.list, archived === undefined ? {} : { archived });

// Calls an action by name with raw JSON, as a client does, so the action's input decoder sees it.
export const called = (name: string, input: Schema.Json) => KernelService.call(name, input);
