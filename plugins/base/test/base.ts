// Runs pico/base on a real kernel with every other first-party plugin but pico/shell, whose import
// of Bun.spawn would make every test that imports this file medium; a medium test passes pico/shell
// in. pico/pi's requests go to a fetch double of Anthropic's endpoint. Beside them run a test
// plugin that adds a system part and exposes a deferred tool, a test plugin that keeps the request
// it sees, and a test plugin that calls the loop's actions.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { base } from "@usepico/base";
import { files } from "@usepico/files";
import { fold } from "@usepico/fold";
import { instructions } from "@usepico/instructions";
import { jobs } from "@usepico/jobs";
import * as Kernel from "@usepico/kernel";
import {
  Action,
  type ActionFailed,
  Actions,
  type HandlerServices,
  Hooks,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { images } from "@usepico/images";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { models } from "@usepico/models";
import { fable } from "@usepico/models/testing";
import {
  anthropicPi,
  fakeAnthropic,
  type Reply,
  said,
  systemIn,
  toolNamesIn,
} from "@usepico/pi/testing";
import { profiles } from "@usepico/profiles";
import { rewind } from "@usepico/rewind";
import { scratch } from "@usepico/scratch";
import { server } from "@usepico/server";
import { sessions as sessionsPlugin } from "@usepico/sessions";
import { skills } from "@usepico/skills";
import { tools } from "@usepico/tools";
import { ToolsApi } from "@usepico/tools/api";
import { transcript } from "@usepico/transcript";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { workspaces } from "@usepico/workspaces";
import { WorkspacesApi } from "@usepico/workspaces/api";

export { tempDir } from "@usepico/kernel/testing";

export const notesPart = "Notes: the user keeps notes.";

type SystemPart = (typeof LoopApi.hooks.request.value.Type)["system"][number];

const NotesApi = Plugin.api("acme/notes", {
  actions: { list: Action.define({ description: "List notes.", output: Schema.String }) },
});

// acme/notes sorts before pico/base and adds its part in extend too, so it runs first, with priority
// 150, between pico/base's and pico/skills'; its deferred tool makes pico/tools add the deferred-tools
// part.
const notes = Plugin.define(NotesApi, {
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.succeed({
            ...request,
            system: [...request.system, { priority: 150, text: notesPart }],
          }),
        { stage: "extend" },
      );
      yield* Hooks.on(
        ToolsApi.hooks.expose,
        (exposed) =>
          Effect.succeed({
            ...exposed,
            groups: [
              ...exposed.groups,
              {
                group: "notes",
                description: "Keeps notes.",
                tools: [
                  { tool: "notes_list", action: NotesApi.actions.list.name, mode: "deferred" },
                ],
              } as const,
            ],
          }),
        { stage: "extend" },
      );
      return { list: { run: () => Effect.succeed("no notes") } };
    }),
});

// acme/watch sorts before pico/base and handles the request in filter, so it sees the system parts
// every extend handler appended, in the order they ran.
const watching = (seen: Array<ReadonlyArray<SystemPart>>) =>
  Plugin.define(Plugin.api("acme/watch", {}), {
    setup: () =>
      Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.sync(() => {
            seen.push(request.system);
            return request;
          }),
        { stage: "filter" },
      ),
  });

const UiApi = Plugin.api("test/ui", {});

type Script<A> = Effect.Effect<
  A,
  ActionFailed,
  | HandlerServices
  | Uses<typeof LoopApi.name>
  | Uses<typeof TranscriptApi.name>
  | Uses<typeof WorkspacesApi.name>
  | Scope.Scope
>;

export const writeText = (path: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    yield* fs.writeFileString(path, text);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

const makeDir = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path, { recursive: true });
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

export const firstSession = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");

const sessions = [
  {
    session: firstSession,
    input: InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK"),
  },
  {
    session: SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS"),
    input: InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS"),
  },
];

// Creates one session in each cwd, one after the other, and waits until each one's first run ends.
export const runIn = (...cwds: ReadonlyArray<string>) =>
  Effect.forEach(cwds, (cwd, at) =>
    Effect.gen(function* () {
      const ids = sessions[at];
      if (ids === undefined) return yield* Effect.die(`no session id for cwd ${at + 1}`);
      yield* Actions.call(LoopApi.actions.create, { id: ids.session, cwd, model: fable });
      yield* Actions.call(LoopApi.actions.send, {
        session: ids.session,
        id: ids.input,
        text: "hi",
      });
      yield* until(ids.session, runEnds(1));
    }),
  );

// The directories the kernel hands every plugin: data holds one directory per plugin.
export interface KernelPaths {
  readonly data: string;
  readonly user: string;
  readonly homedir: string;
}

// pico/base's table in pico.toml, or "off" to leave pico/base out of the kernel.
export type BaseSettings = { readonly cwd?: boolean; readonly os?: boolean } | "off";

export type Also = ReadonlyArray<{
  readonly definition: Kernel.Enabled["definition"];
  readonly name: string;
}>;

// Starts a kernel on `paths`, with the plugins in `also` beside the others, whose model answers
// `replies`, by default "好" to each of two requests, runs script as test/ui once every plugin is up,
// stops the kernel when the script ends, and returns the system parts and the tool names of each model
// request, the system parts acme/watch saw for each, and each plugin's status by plugin name.
export const requestsOf = <A>(
  paths: KernelPaths,
  settings: BaseSettings,
  script: Script<A>,
  replies: ReadonlyArray<Reply> = [[said("好")], [said("好")]],
  also: Also = [],
) =>
  Effect.gen(function* () {
    const fake = fakeAnthropic(replies);
    const seen: Array<ReadonlyArray<SystemPart>> = [];
    const done = yield* Deferred.make<A, ActionFailed>();
    const ui = Plugin.define(UiApi, {
      requires: [LoopApi, TranscriptApi, WorkspacesApi],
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
    const { data, user, homedir } = paths;
    const pi = yield* anthropicPi(fake, data);
    const enabled = [
      { definition: transcript, name: "transcript", settings: {} },
      { definition: images, name: "images", settings: {} },
      { definition: models, name: "models", settings: {} },
      { ...pi, name: "pi" },
      { definition: loop, name: "loop", settings: {} },
      { definition: tools, name: "tools", settings: {} },
      { definition: skills, name: "skills", settings: {} },
      { definition: instructions, name: "instructions", settings: {} },
      { definition: fold, name: "fold", settings: {} },
      { definition: rewind, name: "rewind", settings: {} },
      { definition: files, name: "files", settings: {} },
      { definition: jobs, name: "jobs", settings: {} },
      { definition: profiles, name: "profiles", settings: {} },
      { definition: scratch, name: "scratch", settings: {} },
      { definition: server, name: "server", settings: {} },
      { definition: sessionsPlugin, name: "sessions", settings: {} },
      { definition: workspaces, name: "workspaces", settings: {} },
      { definition: notes, name: "notes", settings: {} },
      { definition: watching(seen), name: "watch", settings: {} },
      ...(settings === "off" ? [] : [{ definition: base, name: "base", settings }]),
      ...also.map(({ definition, name }) => ({ definition, name, settings: {} })),
      { definition: ui, name: "ui", settings: {} },
    ];
    for (const { name } of enabled) yield* makeDir(`${data}/${name}`);
    const statuses = yield* Effect.scoped(
      Effect.flatMap(
        Layer.build(
          Kernel.layer({
            plugins: enabled.map(({ definition, name, settings }) => ({
              definition,
              settings,
              paths: { data: `${data}/${name}`, user, homedir },
            })),
          }),
        ),
        (context) =>
          Effect.as(
            Deferred.await(done),
            Object.fromEntries(
              Context.get(context, Kernel.PluginStatuses).map(({ plugin, status }) => [
                plugin.definition.api.name,
                status,
              ]),
            ),
          ),
      ),
    );
    return { sent: fake.bodies.map(systemIn), tools: fake.bodies.map(toolNamesIn), seen, statuses };
  });

export const systemsOf = <A>(
  paths: KernelPaths,
  settings: BaseSettings,
  script: Script<A>,
  replies?: ReadonlyArray<Reply>,
) => Effect.map(requestsOf(paths, settings, script, replies), ({ sent }) => sent);
