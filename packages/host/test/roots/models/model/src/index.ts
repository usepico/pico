import * as Effect from "effect/Effect";
import { Lifecycle, Plugin, Providers } from "@pico/plugin-api";

const Model = Plugin.api("test/model", {});

export default Plugin.define(Model, {
  setup: () =>
    Effect.gen(function* () {
      yield* Providers.register("model", { call: () => Effect.never });
      yield* Effect.addFinalizer(() => Effect.logInfo(`${Model.id} stopped`));
      yield* Lifecycle.afterStartup(Effect.logInfo(`${Model.id} worked`));
      yield* Effect.logInfo(`${Model.id} set up`);
    }),
});
