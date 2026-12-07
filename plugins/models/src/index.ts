import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import {
  ActionFailed,
  type Context,
  Hooks,
  type ModelRef,
  Plugin,
  PluginData,
  Providers,
  Seq,
  Sessions,
} from "@pico/plugin-api";
import { Sqlite } from "@pico/sqlite";
import { Models } from "./api.ts";
import { modelCaller } from "./call-model.ts";
import { catalogProviders } from "./catalog.ts";
import { choices, migrations } from "./choices.ts";
import { credentials } from "./credentials.ts";
import { wantedModel } from "./roles.ts";
import { keepPiFilesOut } from "./pi-files.ts";
import type { Fetch } from "./retry-guard.ts";
import { Settings } from "./settings.ts";

export interface ModelsOptions {
  readonly fetch?: Fetch;
}

export const modelsPlugin = (options: ModelsOptions = {}) =>
  Plugin.define(Models, {
    settings: Settings,
    setup: (settings) =>
      Effect.gen(function* () {
        const home = yield* Config.String("HOME");
        const dir = yield* PluginData.dir;
        yield* keepPiFilesOut(home).pipe(Effect.provide(BunFileSystem.layer));
        const file = settings.authFile ?? `${home}/.omp/agent/agent.db`;
        const call = modelCaller(
          yield* credentials(file, `${dir}/credentials`).pipe(Effect.provide(BunFileSystem.layer)),
          options.fetch,
        );
        const chosen = choices(yield* Sqlite.open(migrations));
        const provider = {
          call: (context: Context & { readonly model: ModelRef }) =>
            call(context.model, context, context.session.id),
        };
        for (const name of catalogProviders()) yield* Providers.register(name, provider);
        yield* Hooks.context({
          init: (context) =>
            Effect.map(chosen.of(context.session.id, settings.roles.main), (model) => ({
              ...context,
              model,
            })),
          entry: (context) => Effect.succeed(context),
        });

        const resolved = (name: string) => {
          const model = wantedModel(settings.roles, name);
          return typeof model === "string"
            ? Effect.fail(ActionFailed.failed(model))
            : Effect.succeed(model);
        };

        return {
          complete: {
            run: ({ model, system, messages, prompt }) =>
              Effect.gen(function* () {
                const ref = yield* resolved(model);
                const result = yield* call(ref, {
                  system: system === undefined ? [] : [{ key: Models.id, text: system }],
                  actions: [],
                  messages: [
                    ...(messages ?? []),
                    { role: "user", seq: Seq.make(0), parts: [{ type: "text", text: prompt }] },
                  ],
                });
                if (result._tag === "Error")
                  return yield* ActionFailed.failed(result.error.message);
                const text = result.content.flatMap((part) =>
                  part.type === "text" ? [part.text] : [],
                );
                return { text: text.join("\n"), model: ref, usage: result.usage };
              }),
          },
          select: {
            run: ({ model }, { session }) =>
              Effect.gen(function* () {
                const ref = yield* resolved(model);
                yield* chosen.choose(session, ref).pipe(Effect.orDie);
                yield* Sessions.evict([session]);
                return ref;
              }),
          },
        };
      }),
  });

export default modelsPlugin();
