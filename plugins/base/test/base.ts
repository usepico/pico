// Runs pico/base on a real kernel with the real pico/transcript, pico/models, whose requests a
// fetch double of Anthropic's endpoint answers, pico/loop, pico/tools, pico/skills and
// pico/instructions, beside a test plugin that adds a system part and exposes a deferred tool, and
// a test plugin that calls the loop's actions.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { AuthStorage } from "@oh-my-pi/pi-ai/auth-storage";
import { base } from "@usepico/base";
import { instructions } from "@usepico/instructions";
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
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { modelsPlugin } from "@usepico/models";
import { skills } from "@usepico/skills";
import { tools } from "@usepico/tools";
import { ToolsApi } from "@usepico/tools/api";
import { transcript } from "@usepico/transcript";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { fakeAnthropic, type Reply, said, systemIn } from "./fake-anthropic.ts";

export const notesPart = "Notes: the user keeps notes.";

const NotesApi = Plugin.api("acme/notes", {
  actions: { list: Action.query({ description: "List notes.", output: Schema.String }) },
});

// acme/notes sorts before pico/base and adds its part in the before group too, so it runs first; its
// deferred tool makes pico/tools add the deferred-tools part.
const notes = Plugin.define(NotesApi, {
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) => Effect.succeed({ ...request, system: [...request.system, notesPart] }),
        { before: "*" },
      );
      yield* Hooks.on(ToolsApi.hooks.expose, (groups) =>
        Effect.succeed([
          ...groups,
          {
            group: "notes",
            description: "Keeps notes.",
            tools: [{ tool: "notes_list", action: NotesApi.actions.list.name, mode: "deferred" }],
          } as const,
        ]),
      );
      return { list: { run: () => Effect.succeed("no notes") } };
    }),
});

// acme/watch sorts before pico/base and handles the request in the default group, after the before
// group, so it sees what the before group sent.
const watching = (seen: Array<ReadonlyArray<string>>) =>
  Plugin.define(Plugin.api("acme/watch", {}), {
    setup: () =>
      Hooks.on(LoopApi.hooks.request, (request) =>
        Effect.sync(() => {
          seen.push(request.system);
          return request;
        }),
      ),
  });

const UiApi = Plugin.api("test/ui", {});

type Script<A> = Effect.Effect<
  A,
  ActionFailed,
  HandlerServices | Uses<typeof LoopApi.name> | Uses<typeof TranscriptApi.name> | Scope.Scope
>;

// A temp directory, removed when the test's scope closes.
export const tempDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
}).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

export const writeText = (path: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    yield* fs.writeFileString(path, text);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

// pico2-base.txt is pico2's base prompt as written; pico/base sends it without its last section,
// Reporting, and without the newlines that end the section before it.
export const baseText = Effect.flatMap(FileSystem.FileSystem, (fs) =>
  fs.readFileString(`${import.meta.dirname}/pico2-base.txt`),
).pipe(
  Effect.map((text) => text.slice(0, text.indexOf("\n# Reporting\n")).trimEnd()),
  Effect.provide(BunFileSystem.layer),
  Effect.orDie,
);

export const makeDir = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path, { recursive: true });
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

const authFile = (dir: string) =>
  Effect.promise(async () => {
    const file = `${dir}/agent.db`;
    const auth = await AuthStorage.create(file, { copilotBillingProbe: false });
    await auth.credentials.set("anthropic", { type: "api_key", key: "sk-ant-test-0123456789" });
    auth.close();
    return file;
  });

const sessions = [
  {
    session: SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR"),
    input: InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK"),
  },
  {
    session: SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS"),
    input: InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS"),
  },
];

const hasEnded = (session: SessionId) =>
  Effect.map(Actions.call(TranscriptApi.actions.read, { session, limit: 1000 }), ({ entries }) =>
    entries.some(({ kind }) => kind === "run-end"),
  );

// Waits, without polling, until the session's first run ends.
const untilEnded = (session: SessionId) =>
  Effect.scoped(
    Effect.gen(function* () {
      const committed = yield* Actions.subscribe(TranscriptApi.actions.tail, {});
      if (yield* hasEnded(session)) return;
      yield* Stream.runHead(
        Stream.filterEffect(committed, (entry) =>
          entry.session === session ? hasEnded(session) : Effect.succeed(false),
        ),
      );
    }),
  );

// Creates one session in each cwd, one after the other, and waits until each one's first run ends.
export const runIn = (...cwds: ReadonlyArray<string>) =>
  Effect.forEach(cwds, (cwd, at) =>
    Effect.gen(function* () {
      const ids = sessions[at];
      if (ids === undefined) return yield* Effect.die(`no session id for cwd ${at + 1}`);
      yield* Actions.call(LoopApi.actions.create, {
        id: ids.session,
        cwd,
        model: { provider: "anthropic", model: "claude-fable-5" },
      });
      yield* Actions.call(LoopApi.actions.send, {
        session: ids.session,
        id: ids.input,
        text: "hi",
      });
      yield* untilEnded(ids.session);
    }),
  );

// The directories the kernel hands every plugin: data holds one directory per plugin.
export interface KernelPaths {
  readonly data: string;
  readonly user: string;
  readonly homedir: string;
}

// pico/base's table in pico.toml.
export type BaseSettings = { readonly cwd?: boolean; readonly os?: boolean };

// Starts a kernel on `paths` whose model answers `replies`, by default "好" to each of two requests,
// runs script as test/ui once every plugin is up, stops the kernel when the script ends, and returns
// the system parts of each model request and the system parts acme/watch saw for each.
export const requestsOf = <A>(
  paths: KernelPaths,
  settings: BaseSettings,
  script: Script<A>,
  replies: ReadonlyArray<Reply> = [[said("好")], [said("好")]],
) =>
  Effect.gen(function* () {
    const fake = fakeAnthropic(replies);
    const seen: Array<ReadonlyArray<string>> = [];
    const done = yield* Deferred.make<A, ActionFailed>();
    const ui = Plugin.define(UiApi, {
      requires: [LoopApi, TranscriptApi],
      setup: () =>
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          yield* Hooks.on(KernelApi.hooks.started, () =>
            Effect.asVoid(
              Effect.forkIn(
                Effect.flatMap(Effect.exit(Effect.scoped(script)), (exit) =>
                  Deferred.done(done, exit),
                ),
                scope,
              ),
            ),
          );
        }),
    });
    const { data, user, homedir } = paths;
    const models = { authFile: yield* authFile(data) };
    const enabled = [
      { definition: transcript, name: "transcript", settings: {} },
      { definition: modelsPlugin({ fetch: fake.fetch }), name: "models", settings: models },
      { definition: loop, name: "loop", settings: {} },
      { definition: tools, name: "tools", settings: {} },
      { definition: skills, name: "skills", settings: {} },
      { definition: instructions, name: "instructions", settings: {} },
      { definition: notes, name: "notes", settings: {} },
      { definition: watching(seen), name: "watch", settings: {} },
      { definition: base, name: "base", settings },
      { definition: ui, name: "ui", settings: {} },
    ];
    for (const { name } of enabled) yield* makeDir(`${data}/${name}`);
    yield* Effect.scoped(
      Effect.andThen(
        Layer.build(
          Kernel.layer({
            plugins: enabled.map(({ definition, name, settings }) => ({
              definition,
              settings,
              paths: { data: `${data}/${name}`, user, homedir },
            })),
          }),
        ),
        Deferred.await(done),
      ),
    );
    return { sent: fake.bodies.map(systemIn), seen };
  });

export const systemsOf = <A>(
  paths: KernelPaths,
  settings: BaseSettings,
  script: Script<A>,
  replies?: ReadonlyArray<Reply>,
) => Effect.map(requestsOf(paths, settings, script, replies), ({ sent }) => sent);
