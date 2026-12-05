// User plugins for a temporary home. Each one lives outside the repo with no node_modules, so
// effect and @pico/plugin-api reach it only through the daemon's shared modules.
const manifest = '{ "private": true, "type": "module" }\n';

const probe = `
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, Json, Plugin, PluginData } from "@pico/plugin-api";

const Probe = Plugin.api("test/probe", {
  actions: {
    hello: Action.query({
      description: "Say whether this plugin sees the daemon's effect.",
      output: Schema.Struct({ sameEffect: Schema.Boolean }),
    }),
    ticks: Action.query({
      description: "Count every 100 ms until the subscriber stops.",
      stream: true,
      input: Schema.Struct({ label: Schema.String }),
      output: Schema.Int,
    }),
    slow: Action.command({ description: "Run until interrupted.", output: Schema.Null }),
    mark: Action.command({
      description: "Leave a marker in the data directory.",
      input: Schema.Struct({ label: Schema.String }),
      output: Schema.Null,
    }),
    arm: Action.command({
      description: "Try the daemon's port when the plugin closes.",
      input: Schema.Struct({ port: Schema.Int }),
      output: Schema.Null,
    }),
    gc: Action.command({ description: "Collect garbage now.", output: Schema.Null }),
  },
});

export default Plugin.define(Probe, {
  setup: () =>
    Effect.gen(function* () {
      const dir = yield* PluginData.dir;
      const mark = (label) => Effect.promise(() => Bun.write(dir + "/" + label, label));
      let port;
      yield* Effect.addFinalizer(() =>
        port === undefined
          ? Effect.void
          : Effect.promise(() =>
              fetch("http://127.0.0.1:" + port + "/").then(
                (response) => "answered " + response.status,
                () => "refused",
              ),
            ).pipe(
              Effect.tap((seen) => Effect.logInfo("test/probe closes; its port check was " + seen)),
              Effect.flatMap((seen) => mark(seen === "refused" ? "port-refused" : "port-answered")),
            ),
      );
      return {
        hello: { run: () => Effect.succeed({ sameEffect: Json === Schema.Json }) },
        ticks: {
          run: ({ label }) =>
            Stream.fromSchedule(Schedule.spaced("100 millis")).pipe(
              Stream.ensuring(
                Effect.andThen(
                  Effect.logInfo("test/probe ticks " + label + " stopped"),
                  mark("ticks-stopped-" + label),
                ),
              ),
            ),
        },
        slow: {
          run: () =>
            Effect.andThen(mark("slow-started"), Effect.never).pipe(
              Effect.onInterrupt(() =>
                Effect.andThen(mark("slow-interrupted"), Effect.sleep("1 second")),
              ),
            ),
        },
        mark: { run: ({ label }) => Effect.as(mark(label), null) },
        arm: {
          run: (input) =>
            Effect.sync(() => {
              port = input.port;
              return null;
            }),
        },
        gc: {
          run: () =>
            Effect.sync(() => {
              Bun.gc(true);
              return null;
            }),
        },
      };
    }),
});
`;

const lonely = `
import * as Effect from "effect/Effect";
import leftPad from "left-pad";
import { Plugin } from "@pico/plugin-api";

export default Plugin.define(Plugin.api("test/lonely", {}), {
  setup: () => Effect.logInfo(leftPad("lonely", 8)),
});
`;

const inner = `
import * as Effect from "effect/Effect";
import * as Internal from "effect/internal/effect";
import { Plugin } from "@pico/plugin-api";

export default Plugin.define(Plugin.api("test/inner", {}), {
  setup: () => Effect.logInfo(typeof Internal),
});
`;

const sleepy = `
import * as Effect from "effect/Effect";
import { Plugin, PluginData } from "@pico/plugin-api";

export default Plugin.define(Plugin.api("test/sleepy", {}), {
  setup: () =>
    Effect.gen(function* () {
      const dir = yield* PluginData.dir;
      yield* Effect.promise(() => Bun.write(dir + "/setup-waiting", ""));
      while (!(yield* Effect.promise(() => Bun.file(dir + "/release").exists())))
        yield* Effect.sleep("20 millis");
      yield* Effect.logInfo("test/sleepy set up");
    }),
});
`;

const config = `
import * as Effect from "effect/Effect";
import { Plugin } from "@pico/plugin-api";

export default Plugin.define(Plugin.api("acme/config", {}), { setup: () => Effect.void });
`;

const sources = { probe, lonely, inner, sleepy, config };

export type PluginName = keyof typeof sources;

export const writePlugins = async (home: string, names: ReadonlyArray<PluginName>) => {
  for (const name of names) {
    await Bun.write(`${home}/user/plugins/${name}/package.json`, manifest);
    await Bun.write(`${home}/user/plugins/${name}/src/index.ts`, sources[name]);
  }
};
