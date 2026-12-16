// Boots Host.layer on a temporary home with the real pico/transcript, pico/models, pico/loop and
// pico/tools, beside a test plugin that calls actions once every plugin is up.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Host from "@usepico/host";
import {
  type ActionFailed,
  type HandlerServices,
  Hooks,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import loop from "@usepico/loop";
import { LoopApi } from "@usepico/loop/api";
import models from "@usepico/models";
import type { ModelRef } from "@usepico/models/api";
import tools from "@usepico/tools";
import transcript from "@usepico/transcript";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const fable: ModelRef = { provider: "anthropic", model: "claude-fable-5" };

export const builtins: ReadonlyArray<Host.HostPlugin> = [
  { package: "@usepico/transcript", definition: transcript },
  { package: "@usepico/models", definition: models },
  { package: "@usepico/loop", definition: loop },
  { package: "@usepico/tools", definition: tools },
];

export const tempHome = Effect.flatMap(FileSystem.FileSystem, (fs) =>
  fs.makeTempDirectoryScoped(),
).pipe(Effect.provide(BunFileSystem.layer));

export const tomlFile = (home: string) => `${home}/user/pico.toml`;

export const writeToml = (home: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(`${home}/user`, { recursive: true });
    yield* fs.writeFileString(tomlFile(home), text);
  }).pipe(Effect.provide(BunFileSystem.layer));

export const writeFile = (path: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    yield* fs.writeFileString(path, text);
  }).pipe(Effect.provide(BunFileSystem.layer));

export const exists = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(path)).pipe(
    Effect.provide(BunFileSystem.layer),
  );

export const modeOf = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.stat(path)).pipe(
    Effect.map((info) => info.mode & 0o777),
    Effect.provide(BunFileSystem.layer),
  );

export const makeDirWithMode = (path: string, mode: number) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path, { recursive: true });
    yield* fs.chmod(path, mode);
  }).pipe(Effect.provide(BunFileSystem.layer));

export const readToml = (home: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFile(tomlFile(home))).pipe(
    Effect.provide(BunFileSystem.layer),
  );

const CountedApi = Plugin.api("test/counted", {});

// A plugin that counts its setups and keeps the settings the last one received.
export const counted = (
  options: {
    readonly defaultEnabled?: boolean;
    readonly settings?: Schema.Codec<unknown, unknown>;
  } = {},
) => {
  let setups = 0;
  let received: unknown;
  const definition = Plugin.define(CountedApi, {
    ...options,
    setup: (settings) =>
      Effect.sync(() => {
        setups++;
        received = settings;
      }),
  });
  return {
    plugin: { package: "@usepico/test-counted", definition },
    setups: () => setups,
    received: () => received,
  };
};

export const statuses = (report: Host.Report["Service"]) =>
  Object.fromEntries(report.plugins.map((row) => [row.package, row.status]));

export const booted = (
  home: string,
  plugins: ReadonlyArray<Host.HostPlugin>,
  homedir = `${home}/homedir`,
) => Layer.build(Host.layer({ home, homedir, plugins })).pipe(Effect.provide(BunFileSystem.layer));

export const reportOf = (home: string, plugins: ReadonlyArray<Host.HostPlugin> = builtins) =>
  Effect.scoped(Effect.map(booted(home, plugins), (context) => Context.get(context, Host.Report)));

export const UiApi = Plugin.api("test/ui", {});

type Script<A> = Effect.Effect<
  A,
  ActionFailed,
  HandlerServices | Uses<typeof LoopApi.name> | Uses<typeof TranscriptApi.name> | Scope.Scope
>;

// Boots the host with the builtins and test/ui, runs script as test/ui once every plugin is up,
// and closes the host when the script ends.
export const asUi = <A>(home: string, script: Script<A>) =>
  Effect.gen(function* () {
    const done = yield* Deferred.make<A, ActionFailed>();
    const ui = Plugin.define(UiApi, {
      requires: [LoopApi, TranscriptApi],
      setup: () =>
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          yield* Hooks.on(
            KernelApi.hooks.started,
            () =>
              Effect.asVoid(
                Effect.forkIn(
                  Effect.flatMap(Effect.exit(Effect.scoped(script)), (exit) =>
                    Deferred.done(done, exit),
                  ),
                  scope,
                ),
              ),
            { stage: "extend" },
          );
        }),
    });
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const context = yield* booted(home, [
          ...builtins,
          { package: "@usepico/test-ui", definition: ui },
        ]);
        const report = Context.get(context, Host.Report);
        const status = report.plugins.find((row) => row.package === "@usepico/test-ui")?.status;
        if (status?._tag === "Off") return yield* Effect.die(`test/ui is off: ${status.reason}`);
        return { report, result: yield* Deferred.await(done) };
      }),
    );
  });
