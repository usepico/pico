// Runs pico/models and pico/pi-providers on a real kernel in a process of its own, with a login omp sealed in
// PICO_TEST_AUTH_FILE, asks for a reply and for the ready models, and prints the answers and what happened to
// the system keychain. Bun.secrets is a stub before pi-ai loads, so the real keychain is never reached. The caller
// must leave NODE_ENV and BUN_ENV unset: pi-ai switches its vault off under them.
import type * as Context from "effect/Context";
import * as Console from "effect/Console";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Kernel from "@usepico/kernel";
import { Actions, Hooks, KernelApi, Plugin, type Uses } from "@usepico/kernel-api";
import { images } from "@usepico/images";
import { transcript } from "@usepico/transcript";
import { models } from "@usepico/models";
import { ModelsApi } from "@usepico/models/api";
import { settings } from "@usepico/settings";
import { seedSettings } from "@usepico/settings/testing";
import { piProvidersPlugin } from "@usepico/pi-providers";
import { makeFolder } from "./folder.ts";

const calls: Array<string> = [];
const stub = (method: string) => async () => {
  calls.push(method);
  return null;
};
Object.defineProperty(Bun, "secrets", {
  value: { get: stub("get"), set: stub("set"), delete: stub("delete") },
});

const data = Bun.env.PICO_TEST_DATA_DIR ?? "";

const CallerApi = Plugin.api("test/caller", {});

const main = Effect.gen(function* () {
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
  const piProviders = piProvidersPlugin({
    fetch: (input) => {
      const target = new URL(input instanceof Request ? input.url : input);
      return Promise.reject(new Error(`unexpected request to ${target.href}`));
    },
  });
  yield* makeFolder(`${data}/transcript`);
  yield* seedSettings(`${data}/settings`, {
    "pico/pi-providers/authFile": Bun.env.PICO_TEST_AUTH_FILE ?? "",
  });
  yield* Layer.build(
    Kernel.layer({
      plugins: [
        {
          definition: transcript,
          paths: { data: `${data}/transcript`, user: `${data}/user`, homedir: `${data}/home` },
        },
        {
          definition: images,
          paths: { data: `${data}/images`, user: `${data}/user`, homedir: `${data}/home` },
        },
        {
          definition: models,
          paths: { data: `${data}/models`, user: `${data}/user`, homedir: `${data}/home` },
        },
        {
          definition: settings,
          paths: { data: `${data}/settings`, user: `${data}/user`, homedir: `${data}/home` },
        },
        {
          definition: piProviders,
          paths: { data: `${data}/pi-providers`, user: `${data}/user`, homedir: `${data}/home` },
        },
        {
          definition: caller,
          paths: { data: `${data}/caller`, user: `${data}/user`, homedir: `${data}/home` },
        },
      ],
    }),
  );
  const context = yield* Deferred.await(ready);
  const reply = yield* Actions.call(ModelsApi.actions.reply, {
    model: { provider: "github-copilot", model: "claude-opus-5.5" },
    messages: [{ role: "user", parts: [{ type: "text", text: "Hi." }] }],
    cacheKey: "01KDVDNA006WS0A7AS7VS1T4TR",
  }).pipe(Effect.provideContext(context));
  const listed = yield* Actions.call(ModelsApi.actions.list, { ready: true }).pipe(
    Effect.provideContext(context),
  );
  const printed = yield* Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))({
    reply,
    readyProviders: [...new Set(listed.map(({ provider }) => provider))],
    calls,
  });
  yield* Console.log(printed);
}).pipe(Effect.scoped);

await Effect.runPromise(main);
