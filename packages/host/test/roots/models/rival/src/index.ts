import * as Effect from "effect/Effect";
import { Lifecycle, Plugin, Providers } from "@pico/plugin-api";

const Rival = Plugin.api("acme/rival", {});

export default Plugin.define(Rival, {
  setup: () =>
    Effect.gen(function* () {
      yield* Providers.register("model", { call: () => Effect.never });
      yield* Effect.addFinalizer(() => Effect.logInfo(`${Rival.id} stopped`));
      yield* Lifecycle.afterStartup(Effect.logInfo(`${Rival.id} worked`));
      yield* Effect.logInfo(`${Rival.id} set up`);
    }),
});
