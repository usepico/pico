// Runs pico/models and pico/pi-providers on a real kernel in a process of its own, asks it for a Claude, a Codex and
// another Claude reply from the HTTP double at PICO_TEST_MODEL_URL, and prints the answers and the
// environment before and after. Imports nothing that loads pi-ai, so pico/pi-providers is the first to load it.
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

const before = { ...Bun.env };
const url = Bun.env.PICO_TEST_MODEL_URL ?? "";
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
    fetch: (input, init) => {
      const target = new URL(input instanceof Request ? input.url : input);
      // pi-ai hands its proxy to each request; the double runs on this machine.
      return Bun.fetch(`${url}${target.pathname}${target.search}`, { ...init, proxy: undefined });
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
  const replies = yield* Effect.forEach(
    [
      { provider: "github-copilot", model: "claude-opus-5.5" },
      { provider: "openai-codex", model: "gpt-5.6-luna" },
      { provider: "github-copilot", model: "claude-opus-5.5" },
    ],
    (model) =>
      Actions.call(ModelsApi.actions.reply, {
        model,
        messages: [{ role: "user", parts: [{ type: "text", text: "Hi." }] }],
        cacheKey: "01KDVDNA006WS0A7AS7VS1T4TR",
      }).pipe(Effect.provideContext(context)),
  );
  const printed = yield* Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))({
    replies,
    before,
    after: { ...Bun.env },
  });
  yield* Console.log(printed);
}).pipe(Effect.scoped);

await Effect.runPromise(main);
