// Runs pico/models and pico/pi-providers on a real kernel beside a test plugin that calls their actions.
import { settings } from "@usepico/settings";
import { SettingsApi } from "@usepico/settings/api";
import { seedSettings } from "@usepico/settings/testing";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { vi } from "@effect/vitest";
import { Database } from "bun:sqlite";
import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import { AuthStorage, type OAuthCredential } from "@oh-my-pi/pi-ai/auth-storage";
import * as Kernel from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import {
  type ActionFailed,
  Actions,
  Hooks,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { images } from "@usepico/images";
import { transcript } from "@usepico/transcript";
import { type ImageRef, ImagesApi } from "@usepico/images/api";
import { models } from "@usepico/models";
import {
  type Message,
  type ModelRef,
  ModelsApi,
  type Provider,
  type Tool,
} from "@usepico/models/api";
import { type PiProvidersOptions, piProvidersPlugin } from "@usepico/pi-providers";
import { PiProvidersApi } from "@usepico/pi-providers/api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { redirectTo } from "./fake-model.ts";

// The first test of a file waits for pico/pi-providers to load pi-ai, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

export { tempDir } from "@usepico/kernel/testing";

export const copilotKey = "tid=fake;exp=9999999999;proxy-ep=proxy.individual.githubcopilot.com";

// Writes credentials the way omp does, so a test can stand in for omp's agent.db.
export const authFile = (
  dir: string,
  credentials: Readonly<
    Record<string, string | OAuthCredential | ReadonlyArray<string | OAuthCredential>>
  >,
) =>
  Effect.promise(async () => {
    const file = `${dir}/agent.db`;
    const auth = await AuthStorage.create(file, { copilotBillingProbe: false });
    for (const [provider, stored] of Object.entries(credentials))
      await auth.credentials.set(
        provider,
        (typeof stored === "string" || "type" in stored ? [stored] : stored).map((credential) =>
          typeof credential === "string" ? { type: "api_key", key: credential } : credential,
        ),
      );
    auth.close();
    return file;
  });

// A second omp that keeps the file open: when a database's last connection closes, SQLite deletes its
// WAL and shared memory on Linux and keeps them on macOS.
export const heldOpen = (file: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const omp = new Database(file);
      omp.query("SELECT count(*) FROM sqlite_schema").get();
      return omp;
    }),
    (omp) => Effect.sync(() => omp.close()),
  );

type ReplyAction = typeof ModelsApi.actions.reply;
export type ReplyInput = ReplyAction["input"]["Type"];
export type ReplyOutput = ReplyAction["output"]["Type"];

export interface Started {
  readonly check: (
    model: ModelRef,
  ) => Effect.Effect<(typeof ModelsApi.actions.check.output)["Type"], ActionFailed>;
  readonly reply: (input: ReplyInput) => Effect.Effect<ReplyOutput, ActionFailed>;
  readonly list: (
    input: (typeof ModelsApi.actions.list.input)["Type"],
  ) => Effect.Effect<(typeof ModelsApi.actions.list.output)["Type"], ActionFailed>;
  // The providers pico/models collects for a call.
  readonly providers: Effect.Effect<ReadonlyArray<Provider>>;
  readonly piReply: (input: ReplyInput) => Effect.Effect<ReplyOutput, ActionFailed>;
  // Saves the login file while pico runs, null for the default place.
  readonly saveAuthFile: (file: string | null) => Effect.Effect<unknown, ActionFailed>;
  // Adds an image to pico/images and answers its reference as an image part.
  readonly keep: (
    data: Uint8Array,
  ) => Effect.Effect<ImageRef & { readonly type: "image" }, ActionFailed>;
}

type Caller =
  | Actions
  | Uses<
      | typeof ModelsApi.name
      | typeof PiProvidersApi.name
      | typeof ImagesApi.name
      | typeof SettingsApi.name
      | typeof TranscriptApi.name
    >;

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");

// The folder pico/images keeps S1's images in, for a pico/models whose data is under dir.
export const imagesIn = (dir: string) => `${dir}-images/${S1}`;

const CallerApi = Plugin.api("test/caller", {});

export const startModels = (
  table: { readonly authFile?: string },
  options: PiProvidersOptions & {
    readonly fakeUrl?: string;
    readonly dir?: string;
    readonly homedir?: string;
    readonly beside?: Kernel.Enabled["definition"];
  } = {},
): Effect.Effect<Started, unknown, Scope.Scope> =>
  Effect.gen(function* () {
    const definition = piProvidersPlugin({
      ...(options.fakeUrl === undefined ? {} : { fetch: redirectTo(options.fakeUrl) }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
    const dir = options.dir ?? `${yield* tempDir}/pi-providers`;
    yield* seedSettings(
      `${dir}-settings`,
      Object.fromEntries(
        Object.entries(table).map(([key, value]) => [`pico/pi-providers/${key}`, value]),
      ),
    );
    const paths = (data: string) => ({
      data,
      user: `${dir}-user`,
      homedir: options.homedir ?? `${dir}-home`,
    });
    yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.makeDirectory(dir, { recursive: true });
      yield* fs.makeDirectory(`${dir}-transcript`, { recursive: true });
    }).pipe(Effect.provide(BunFileSystem.layer));
    const ready = yield* Deferred.make<Context.Context<Caller>>();
    let collected: ReadonlyArray<Provider> = [];
    const caller = Plugin.define(CallerApi, {
      requires: [ModelsApi, PiProvidersApi, ImagesApi, KernelApi, SettingsApi, TranscriptApi],
      setup: () =>
        Effect.andThen(
          Hooks.on(
            ModelsApi.hooks.providers,
            (providers) => Effect.sync(() => (collected = providers)),
            { stage: "final" },
          ),
          Hooks.on(
            KernelApi.hooks.started,
            () =>
              Effect.flatMap(Effect.context<Caller>(), (context) =>
                Deferred.succeed(ready, context),
              ),
            { stage: "extend" },
          ),
        ),
    });
    yield* Layer.build(
      Kernel.layer({
        plugins: [
          { definition: transcript, paths: paths(`${dir}-transcript`) },
          { definition: images, paths: paths(`${dir}-images`) },
          { definition: models, paths: paths(`${dir}-models`) },
          { definition: settings, paths: paths(`${dir}-settings`) },
          { definition, paths: paths(dir) },
          { definition: caller, paths: paths(`${dir}-caller`) },
          ...(options.beside === undefined
            ? []
            : [{ definition: options.beside, paths: paths(`${dir}-beside`) }]),
        ],
      }),
    );
    const context = yield* Deferred.await(ready);
    const check = (model: ModelRef) =>
      Actions.call(ModelsApi.actions.check, { model }).pipe(Effect.provideContext(context));
    return {
      check,
      list: (input) =>
        Actions.call(ModelsApi.actions.list, input).pipe(Effect.provideContext(context)),
      providers: Effect.map(
        Effect.result(check({ provider: "none", model: "none" })),
        () => collected,
      ),
      reply: (input) =>
        Actions.call(ModelsApi.actions.reply, input).pipe(Effect.provideContext(context)),
      saveAuthFile: (file) =>
        Actions.call(SettingsApi.actions.save, {
          set: { "pico/pi-providers/authFile": file },
          reset: [],
        }).pipe(Effect.provideContext(context)),
      piReply: (input) =>
        Actions.call(PiProvidersApi.actions.reply, input).pipe(Effect.provideContext(context)),
      keep: (data) =>
        Actions.call(TranscriptApi.actions.create, { id: S1, cwd: "/tmp/w" }).pipe(
          Effect.andThen(Actions.call(ImagesApi.actions.add, { session: S1, data })),
          Effect.map(({ source: _source, ...ref }) => ({ type: "image" as const, ...ref })),
          Effect.provideContext(context),
        ),
    };
  });

export const user = (text: string): Message => ({ role: "user", parts: [{ type: "text", text }] });

export const request = (
  model: ModelRef,
  messages: ReadonlyArray<Message>,
  tools: ReadonlyArray<Tool> = [],
): ReplyInput => ({ model, system: ["You are a test."], tools, messages });
