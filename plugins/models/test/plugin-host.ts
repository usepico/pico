// Runs pico/models' setup and handlers against in-memory plugin-api services, the way core would.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { AuthStorage, type OAuthCredential } from "@oh-my-pi/pi-ai/auth-storage";
import {
  type ActionSpec,
  Actions,
  CallId,
  type Context as PicoContext,
  type ContextHook,
  Hooks,
  InputId,
  Lifecycle,
  type Message,
  type ModelRef,
  PluginData,
  type Provider,
  type ProviderResult,
  Providers,
  Seq,
  SessionId,
  Sessions,
  Transcript,
} from "@pico/plugin-api";
import { modelsPlugin, type ModelsOptions } from "@pico/plugin-models";
import { Models } from "@pico/plugin-models/api";
import { redirectTo } from "./fake-model.ts";

export const copilotKey = "tid=fake;exp=9999999999;proxy-ep=proxy.individual.githubcopilot.com";
export const opus = "github-copilot/claude-opus-5.5";
export const luna = "github-copilot/gpt-6-luna";

const unused = (service: string) => Effect.die(`pico/models used ${service} in a test`);

export const session = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const otherSession = SessionId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");

export const tempDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.makeTempDirectoryScoped();
}).pipe(Effect.provide(BunFileSystem.layer));

// Writes credentials the way omp does, so a test can stand in for omp's agent.db.
export const authFile = (
  dir: string,
  credentials: Readonly<Record<string, string | OAuthCredential | ReadonlyArray<string>>>,
) =>
  Effect.promise(async () => {
    const file = `${dir}/agent.db`;
    const auth = await AuthStorage.create(file, { copilotBillingProbe: false });
    for (const [provider, credential] of Object.entries(credentials))
      await auth.credentials.set(
        provider,
        typeof credential === "string"
          ? { type: "api_key", key: credential }
          : "type" in credential
            ? credential
            : credential.map((key) => ({ type: "api_key" as const, key })),
      );
    auth.close();
    return file;
  });

export interface Started {
  readonly providers: ReadonlyMap<string, Provider>;
  readonly call: (
    context: PicoContext & { readonly model: ModelRef },
  ) => Effect.Effect<ProviderResult>;
  readonly init: (context: PicoContext) => Effect.Effect<PicoContext, unknown>;
  readonly complete: (input: unknown) => Effect.Effect<unknown, unknown>;
  readonly select: (session: SessionId, input: unknown) => Effect.Effect<unknown, unknown>;
  readonly evicted: ReadonlyArray<SessionId>;
}

const handlerServices = (dir: string, evicted: SessionId[]) =>
  Context.make(PluginData, PluginData.of({ dir })).pipe(
    Context.add(
      Sessions,
      Sessions.of({
        create: () => unused("Sessions.create"),
        send: () => unused("Sessions.send"),
        interrupt: () => unused("Sessions.interrupt"),
        delete: () => unused("Sessions.delete"),
        exists: () => unused("Sessions.exists"),
        cached: unused("Sessions.cached"),
        evict: (ids) => Effect.sync(() => void evicted.push(...ids)),
      }),
    ),
    Context.add(
      Transcript,
      Transcript.of({
        read: () => unused("Transcript"),
        tail: () => {
          throw new Error("pico/models used Transcript.tail in a test");
        },
      }),
    ),
    Context.add(
      Actions,
      Actions.of({ call: () => unused("Actions.call"), find: () => unused("Actions.find") }),
    ),
  );

export const startModels = (
  table: unknown,
  options: ModelsOptions & { readonly fakeUrl?: string; readonly dir?: string } = {},
): Effect.Effect<Started, unknown, Scope.Scope> =>
  Effect.gen(function* () {
    const definition = modelsPlugin({
      ...(options.fakeUrl === undefined ? {} : { fetch: redirectTo(options.fakeUrl) }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
    const schema = definition.settings;
    if (schema === undefined) return yield* Effect.die("pico/models declares no settings");
    const settings = yield* Schema.decodeUnknownEffect(schema)(table);
    const dir = options.dir ?? `${yield* tempDir}/models`;
    yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.makeDirectory(dir, { recursive: true });
    }).pipe(Effect.provide(BunFileSystem.layer));
    const providers = new Map<string, Provider>();
    const contextHooks: ContextHook[] = [];
    const evicted: SessionId[] = [];
    const services = handlerServices(dir, evicted);
    const hooks = Hooks.of({
      context: (hook) => Effect.sync(() => void contextHooks.push(hook)),
      actionCall: { on: () => unused("Hooks.actionCall") },
      run: () => unused("Hooks.run"),
      on: () => unused("Hooks.on"),
    });
    const handlers = yield* definition.setup(settings).pipe(
      Effect.provideService(
        Providers,
        Providers.of({
          register: (name, provider) => Effect.sync(() => void providers.set(name, provider)),
        }),
      ),
      Effect.provideService(Hooks, hooks),
      Effect.provideService(Lifecycle, Lifecycle.of({ afterStartup: () => unused("Lifecycle") })),
      Effect.provideContext(services),
    );
    const call = (id: string, session: SessionId | undefined) => ({
      id: CallId.make(id),
      action: Models.actions.select.name,
      session,
      by: { _tag: "Client" } as const,
      root: { _tag: "Client" } as const,
    });
    return {
      providers,
      call: (context) => {
        const provider = providers.get(context.model.provider);
        return provider === undefined
          ? Effect.die(`no provider ${context.model.provider}`)
          : provider
              .call(context)
              .pipe(Effect.provideContext(services.pipe(Context.add(Hooks, hooks))));
      },
      init: (context) =>
        Effect.gen(function* () {
          let built = context;
          for (const hook of contextHooks) built = yield* hook.init(built);
          return built;
        }).pipe(Effect.provideContext(services.pipe(Context.add(Hooks, hooks)))),
      complete: (input) =>
        Schema.decodeUnknownEffect(Models.actions.complete.input)(input).pipe(
          Effect.flatMap((decoded) => handlers.complete.run(decoded, call("c1", undefined))),
          Effect.provideContext(services.pipe(Context.add(Hooks, hooks))),
        ),
      select: (session, input) =>
        Schema.decodeUnknownEffect(Models.actions.select.input)(input).pipe(
          Effect.flatMap((decoded) =>
            handlers.select.run(decoded, { ...call("c2", session), session }),
          ),
          Effect.provideContext(services.pipe(Context.add(Hooks, hooks))),
        ),
      evicted,
    };
  });

export const loadedContext = (
  messages: ReadonlyArray<Message> = [],
  actions: ReadonlyArray<ActionSpec> = [],
  id: SessionId = session,
): PicoContext => ({
  session: { id, cwd: "/tmp/s1" },
  system: [{ key: "test/base", text: "You are a test." }],
  actions,
  messages,
  state: {},
});

export const contextOf = (
  model: ModelRef,
  messages: ReadonlyArray<Message>,
  actions: ReadonlyArray<ActionSpec> = [],
): PicoContext & { readonly model: ModelRef } => ({
  ...loadedContext(messages, actions),
  model,
});

export const userText = (seq: number, text: string): Message => ({
  role: "user",
  seq: Seq.make(seq),
  parts: [{ type: "text", text }],
});

export const inputId = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");
