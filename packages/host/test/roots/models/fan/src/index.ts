import * as Effect from "effect/Effect";
import { Lifecycle, Plugin } from "@pico/plugin-api";

const Fan = Plugin.api("acme/fan", {});

export default Plugin.define(Fan, {
  requires: [Plugin.api("acme/rival", {})],
  setup: () =>
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.logInfo(`${Fan.id} stopped`));
      yield* Lifecycle.afterStartup(Effect.logInfo(`${Fan.id} worked`));
      yield* Effect.logInfo(`${Fan.id} set up`);
    }),
});
