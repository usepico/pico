import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import {
  Actions,
  type HandlerServices,
  Hooks,
  Lifecycle,
  Plugin,
  PluginData,
  PluginId,
} from "@pico/plugin-api";
import { Config, Plugins } from "../../../../../src/api/index.ts";
import { offeredAt, probedAt } from "../../../../probes.ts";
import { Probe } from "./api.ts";

export default Plugin.define(Probe, {
  requires: [Config, Plugins],
  setup: () =>
    Effect.gen(function* () {
      const dir = yield* PluginData.dir;
      yield* Hooks.context({
        init: (context) =>
          Effect.sync(() => {
            offeredAt(dir).resolve(context.actions.map(({ name }) => name));
            return context;
          }),
        entry: Effect.succeed,
      });
      yield* Lifecycle.afterStartup(
        Effect.gen(function* () {
          const [listed, got] = yield* Effect.all(
            [
              Effect.exit(Actions.call(Plugins.actions.list, {})),
              Effect.exit(Actions.call(Config.actions.get, { plugin: PluginId.make("test/fine") })),
            ],
            { concurrency: "unbounded" },
          );
          const services = yield* Effect.context<HandlerServices>();
          probedAt(dir).resolve({ listed, got, services });
        }),
      );
      return {
        ping: { run: () => Effect.succeed("pong") },
        ticks: {
          run: ({ after, until }) =>
            Stream.range(after + 1, until).pipe(Stream.map((n) => ({ n }))),
        },
      };
    }),
});
