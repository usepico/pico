import * as Effect from "effect/Effect";
import {
  Actions,
  type HandlerServices,
  Hooks,
  Lifecycle,
  Plugin,
  PluginData,
} from "@pico/plugin-api";
import { Config, Plugins } from "../../../../../src/index.ts";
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
          const listed = yield* Effect.exit(Actions.call(Plugins.actions.list, {}));
          const services = yield* Effect.context<HandlerServices>();
          probedAt(dir).resolve({ listed, services });
        }),
      );
      return { ping: { run: () => Effect.succeed("pong") } };
    }),
});
