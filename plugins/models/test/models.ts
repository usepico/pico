// Runs pico/models on a real kernel beside a test plugin that calls pico/models/reply.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { AuthStorage, type OAuthCredential } from "@oh-my-pi/pi-ai/auth-storage";
import * as Kernel from "@usepico/kernel";
import {
  type ActionFailed,
  Actions,
  Hooks,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { type ModelsOptions, modelsPlugin } from "@usepico/models";
import { type Message, type ModelRef, ModelsApi, type Tool } from "@usepico/models/api";
import { redirectTo } from "./fake-model.ts";

export const copilotKey = "tid=fake;exp=9999999999;proxy-ep=proxy.individual.githubcopilot.com";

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

type ReplyAction = typeof ModelsApi.actions.reply;
export type ReplyInput = ReplyAction["input"]["Type"];
export type ReplyOutput = ReplyAction["output"]["Type"];

export interface Started {
  readonly check: (
    model: ModelRef,
  ) => Effect.Effect<(typeof ModelsApi.actions.check.output)["Type"], ActionFailed>;
  readonly reply: (input: ReplyInput) => Effect.Effect<ReplyOutput, ActionFailed>;
}

const CallerApi = Plugin.api("test/caller", {});

export const startModels = (
  table: unknown,
  options: ModelsOptions & {
    readonly fakeUrl?: string;
    readonly dir?: string;
    readonly homedir?: string;
  } = {},
): Effect.Effect<Started, unknown, Scope.Scope> =>
  Effect.gen(function* () {
    const definition = modelsPlugin({
      ...(options.fakeUrl === undefined ? {} : { fetch: redirectTo(options.fakeUrl) }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
    const schema = definition.settings;
    if (schema === undefined) return yield* Effect.die("pico/models declares no settings");
    const settings = yield* Schema.decodeUnknownEffect(schema, { onExcessProperty: "error" })(
      table,
    );
    const dir = options.dir ?? `${yield* tempDir}/models`;
    const paths = (data: string) => ({
      data,
      user: `${dir}-user`,
      homedir: options.homedir ?? `${dir}-home`,
    });
    yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.makeDirectory(dir, { recursive: true });
    }).pipe(Effect.provide(BunFileSystem.layer));
    const ready = yield* Deferred.make<Context.Context<Actions | Uses<typeof ModelsApi.name>>>();
    const caller = Plugin.define(CallerApi, {
      requires: [ModelsApi, KernelApi],
      setup: () =>
        Hooks.on(
          KernelApi.hooks.started,
          () =>
            Effect.flatMap(Effect.context<Actions | Uses<typeof ModelsApi.name>>(), (context) =>
              Deferred.succeed(ready, context),
            ),
          { stage: "extend" },
        ),
    });
    yield* Layer.build(
      Kernel.layer({
        plugins: [
          { definition, settings, paths: paths(dir) },
          { definition: caller, settings: {}, paths: paths(`${dir}-caller`) },
        ],
      }),
    );
    const context = yield* Deferred.await(ready);
    return {
      check: (model) =>
        Actions.call(ModelsApi.actions.check, { model }).pipe(Effect.provideContext(context)),
      reply: (input) =>
        Actions.call(ModelsApi.actions.reply, input).pipe(Effect.provideContext(context)),
    };
  });

export const user = (text: string): Message => ({ role: "user", parts: [{ type: "text", text }] });

export const request = (
  model: ModelRef,
  messages: ReadonlyArray<Message>,
  tools: ReadonlyArray<Tool> = [],
): ReplyInput => ({ model, system: ["You are a test."], tools, messages });
