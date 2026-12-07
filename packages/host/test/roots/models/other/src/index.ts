import * as Effect from "effect/Effect";
import { Lifecycle, Plugin, Providers } from "@pico/plugin-api";

const Other = Plugin.api("acme/other", {});

export default Plugin.define(Other, {
  setup: () =>
    Effect.gen(function* () {
      yield* Providers.register("model", { call: () => Effect.never });
      yield* Effect.addFinalizer(() => Effect.logInfo(`${Other.id} stopped`));
      yield* Lifecycle.afterStartup(Effect.logInfo(`${Other.id} worked`));
      yield* Effect.logInfo(`${Other.id} set up`);
    }),
});
