// Runs pico/models and pico/pi on a real kernel beside a test plugin that calls their actions.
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
import { tempDir } from "@usepico/kernel/testing";
import {
  type ActionFailed,
  Actions,
  Hooks,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { models } from "@usepico/models";
import {
  type Message,
  type ModelRef,
  ModelsApi,
  type Provider,
  type Tool,
} from "@usepico/models/api";
import { type PiOptions, piPlugin } from "@usepico/pi";
import { PiApi } from "@usepico/pi/api";
import { redirectTo } from "./fake-model.ts";

export { tempDir } from "@usepico/kernel/testing";

export const copilotKey = "tid=fake;exp=9999999999;proxy-ep=proxy.individual.githubcopilot.com";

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
  // The providers pico/models collects for a call.
  readonly providers: Effect.Effect<ReadonlyArray<Provider>>;
  readonly piReply: (input: ReplyInput) => Effect.Effect<ReplyOutput, ActionFailed>;
}

type Caller = Actions | Uses<typeof ModelsApi.name | typeof PiApi.name>;

const CallerApi = Plugin.api("test/caller", {});

export const startModels = (
  table: unknown,
  options: PiOptions & {
    readonly fakeUrl?: string;
    readonly dir?: string;
    readonly homedir?: string;
    readonly beside?: Kernel.Enabled["definition"];
  } = {},
): Effect.Effect<Started, unknown, Scope.Scope> =>
  Effect.gen(function* () {
    const definition = piPlugin({
      ...(options.fakeUrl === undefined ? {} : { fetch: redirectTo(options.fakeUrl) }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
    const schema = definition.settings;
    if (schema === undefined) return yield* Effect.die("pico/pi declares no settings");
    const settings = yield* Schema.decodeUnknownEffect(schema, { onExcessProperty: "error" })(
      table,
    );
    const dir = options.dir ?? `${yield* tempDir}/pi`;
    const paths = (data: string) => ({
      data,
      user: `${dir}-user`,
      homedir: options.homedir ?? `${dir}-home`,
    });
    yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.makeDirectory(dir, { recursive: true });
    }).pipe(Effect.provide(BunFileSystem.layer));
    const ready = yield* Deferred.make<Context.Context<Caller>>();
    let collected: ReadonlyArray<Provider> = [];
    const caller = Plugin.define(CallerApi, {
      requires: [ModelsApi, PiApi, KernelApi],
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
          { definition: models, settings: {}, paths: paths(`${dir}-models`) },
          { definition, settings, paths: paths(dir) },
          { definition: caller, settings: {}, paths: paths(`${dir}-caller`) },
          ...(options.beside === undefined
            ? []
            : [{ definition: options.beside, settings: {}, paths: paths(`${dir}-beside`) }]),
        ],
      }),
    );
    const context = yield* Deferred.await(ready);
    const check = (model: ModelRef) =>
      Actions.call(ModelsApi.actions.check, { model }).pipe(Effect.provideContext(context));
    return {
      check,
      providers: Effect.map(
        Effect.result(check({ provider: "none", model: "none" })),
        () => collected,
      ),
      reply: (input) =>
        Actions.call(ModelsApi.actions.reply, input).pipe(Effect.provideContext(context)),
      piReply: (input) =>
        Actions.call(PiApi.actions.reply, input).pipe(Effect.provideContext(context)),
    };
  });

export const user = (text: string): Message => ({ role: "user", parts: [{ type: "text", text }] });

export const request = (
  model: ModelRef,
  messages: ReadonlyArray<Message>,
  tools: ReadonlyArray<Tool> = [],
): ReplyInput => ({ model, system: ["You are a test."], tools, messages });
