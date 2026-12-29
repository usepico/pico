// Boots pico/models and pico/pi-providers beside test/later, which requires pico/pi-providers and so sets up after it. The
// pi-ai load first holds the thread for 1.2 seconds, the way pi-ai's import does on a cold
// checkout. Prints each plugin's status, whether the load had started when the boot ended, whether
// it started after, and whether the block ran.
import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Kernel from "@usepico/kernel";
import { Plugin } from "@usepico/kernel-api";
import { images } from "@usepico/images";
import { transcript } from "@usepico/transcript";
import { models } from "@usepico/models";
import { piProvidersPlugin } from "@usepico/pi-providers";
import { settings } from "@usepico/settings";
import { seedSettings } from "@usepico/settings/testing";
import { PiProvidersApi } from "@usepico/pi-providers/api";
import { makeFolder } from "./folder.ts";

const data = Bun.env.PICO_TEST_DATA_DIR ?? "";

const LaterApi = Plugin.api("test/later", {});

// A setup that waits on the event loop, the way one that reads its files does.
const later = Plugin.define(LaterApi, {
  requires: [PiProvidersApi],
  setup: () => Effect.sleep("10 millis"),
});

const main = Effect.gen(function* () {
  yield* makeFolder(`${data}/transcript`);
  yield* seedSettings(`${data}/settings`, {});
  const loading = yield* Deferred.make<void>();
  const blocked = yield* Deferred.make<void>();
  const piProviders = piProvidersPlugin({
    beforeLoad: Deferred.succeed(loading, undefined).pipe(
      Effect.andThen(Effect.sync(() => Bun.sleepSync(1200))),
      Effect.andThen(Deferred.succeed(blocked, undefined)),
      Effect.asVoid,
    ),
  });
  const context = yield* Layer.build(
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
          definition: later,
          paths: { data: `${data}/later`, user: `${data}/user`, homedir: `${data}/home` },
        },
      ],
    }),
  );
  const loadingAtBoot = yield* Deferred.isDone(loading);
  const loadStarted = Option.isSome(
    yield* Effect.timeoutOption(Deferred.await(loading), "10 seconds"),
  );
  const blockRan = Option.isSome(
    yield* Effect.timeoutOption(Deferred.await(blocked), "10 seconds"),
  );
  const statuses = Context.get(context, Kernel.PluginStatuses).map(({ plugin, status }) => ({
    plugin: plugin.definition.api.name,
    status: status._tag === "On" ? status._tag : status.reason._tag,
  }));
  yield* Console.log(
    yield* Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))({
      statuses,
      loadingAtBoot,
      loadStarted,
      blocked: blockRan,
    }),
  );
}).pipe(Effect.scoped);

await Effect.runPromise(main);
