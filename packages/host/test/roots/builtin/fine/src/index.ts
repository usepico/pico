import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Plugin, PluginData } from "@pico/plugin-api";

const Settings = Schema.Struct({
  limit: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(10))),
  greeting: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("Hello"))),
});

export const Fine = Plugin.api("test/fine", {
  actions: {
    show: Action.query({
      description: "Show the settings and the data directory this plugin started with.",
      output: Schema.Struct({ settings: Settings, dir: Schema.String }),
    }),
  },
});

export default Plugin.define(Fine, {
  settings: Settings,
  setup: (settings) =>
    Effect.gen(function* () {
      const dir = yield* PluginData.dir;
      yield* Effect.logInfo(`${Fine.id} set up`, { settings, dir });
      return { show: { run: () => Effect.succeed({ settings, dir }) } };
    }),
});
