import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import * as Kernel from "@pico/kernel";
import { Action, type HandlerOptions, Hooks, KernelApi, Plugin } from "@pico/kernel-api";
import { dispatch } from "../../kernel-api/example/dispatch.ts";
import { todo } from "../../kernel-api/example/todo.ts";
import { todoStats } from "../../kernel-api/example/todo-stats.ts";
import { todoTidy } from "../../kernel-api/example/todo-tidy.ts";

const events: Array<readonly [millis: number, line: string]> = [];
const note = (line: string) =>
  Effect.map(Clock.currentTimeMillis, (now) => {
    events.push([now, line]);
  });

const traced =
  (
    name: string,
    options: {
      readonly setup?: Effect.Effect<void, string>;
      readonly started?: HandlerOptions;
      readonly onStarted?: Effect.Effect<void, string>;
    } = {},
  ) =>
  () =>
    Effect.gen(function* () {
      yield* note(`setup ${name}`);
      yield* Effect.addFinalizer(() => note(`finalizer ${name}`));
      if (options.started !== undefined)
        yield* Hooks.on(
          KernelApi.hooks.started,
          () => Effect.andThen(options.onStarted ?? Effect.void, note(`started handler ${name}`)),
          options.started,
        );
      yield* options.setup ?? Effect.void;
    });

const CycleA = Plugin.api("acme/cycle-a", {});
const CycleB = Plugin.api("acme/cycle-b", {});
const CycleReport = Plugin.api("acme/cycle-report", {});
const Flaky = Plugin.api("acme/flaky", {});
const FlakyReport = Plugin.api("acme/flaky-report", {});
const Slow = Plugin.api("acme/slow", {});
const First = Plugin.api("acme/first", {});
const Eager = Plugin.api("acme/eager", {});
const EagerPanel = Plugin.api("acme/eager-panel", {});
const BrokenStart = Plugin.api("acme/broken-start", {});
const SlowStart = Plugin.api("acme/slow-start", {});
const Twin = Plugin.api("acme/twin", {});
const Impostor = Plugin.api("acme/impostor", {});
const Render = Plugin.api("acme/render", {
  actions: {
    show: Action.query({ description: "Show the latest note.", output: Schema.String }),
  },
});

const withRender = { run: () => Effect.succeed("a note"), render: (note: string) => `> ${note}` };
const hidden: { readonly run: () => Effect.Effect<string> } = withRender;
const impostor = Plugin.define(Impostor, { setup: traced("acme/impostor") });
const eager = Plugin.define(Eager, {
  setup: traced("acme/eager", { started: { before: [First.name] } }),
});

const plugins: ReadonlyArray<readonly [Kernel.Enabled["definition"], yields: boolean]> = [
  [todo, false],
  [todoTidy, false],
  [todoStats, false],
  [dispatch, false],
  [Plugin.define(CycleA, { requires: [CycleB], setup: traced("acme/cycle-a") }), true],
  [Plugin.define(CycleB, { requires: [CycleA], setup: traced("acme/cycle-b") }), true],
  [Plugin.define(CycleReport, { requires: [CycleA], setup: traced("acme/cycle-report") }), false],
  [
    Plugin.define(Flaky, {
      setup: traced("acme/flaky", { setup: Effect.fail("the config server is unreachable") }),
    }),
    false,
  ],
  [Plugin.define(FlakyReport, { requires: [Flaky], setup: traced("acme/flaky-report") }), false],
  [Plugin.define(Slow, { setup: traced("acme/slow", { setup: Effect.never }) }), true],
  [
    Plugin.define(First, { setup: traced("acme/first", { started: { before: [Eager.name] } }) }),
    false,
  ],
  [eager, true],
  [Plugin.define(EagerPanel, { requires: [Eager], setup: traced("acme/eager-panel") }), true],
  [
    Plugin.define(BrokenStart, {
      setup: traced("acme/broken-start", {
        started: {},
        onStarted: Effect.fail("the cache is cold"),
      }),
    }),
    false,
  ],
  [
    Plugin.define(SlowStart, {
      setup: traced("acme/slow-start", {
        started: { timeout: Duration.seconds(1) },
        onStarted: Effect.sleep("5 seconds"),
      }),
    }),
    false,
  ],
  [Plugin.define(Twin, { setup: traced("acme/twin (1)") }), false],
  [Plugin.define(Twin, { setup: traced("acme/twin (2)") }), true],
  [{ ...impostor, api: { ...impostor.api, name: KernelApi.name } }, true],
  [
    Plugin.define(Render, {
      setup: () => Effect.andThen(traced("acme/render")(), Effect.succeed({ show: hidden })),
    }),
    false,
  ],
];

const stepLine = (step: Kernel.BootStep) => {
  switch (step._tag) {
    case "SetUp":
      return `boot step: setting up ${step.plugin}`;
    case "Stop":
      return `boot step: stopping ${step.plugin}`;
    case "Started":
      return "boot step: running pico/kernel/started";
  }
};

const warnings = Logger.layer([
  Logger.make<unknown, void>(({ logLevel, message, date }) => {
    if (logLevel === "Warn")
      events.push([
        date.getTime(),
        `warning: ${String(Array.isArray(message) ? message[0] : message)}`,
      ]);
  }),
]);

const main = Effect.gen(function* () {
  const began = yield* Clock.currentTimeMillis;
  const statuses = yield* Effect.scoped(
    Effect.gen(function* () {
      const context = yield* Layer.build(
        Kernel.layer({
          plugins: plugins.map(([definition, yields]) => ({
            definition,
            settings: {},
            yields,
            dataDir: `/home/me/.pico/data/${definition.api.name}`,
          })),
          onBootStep: (step) => note(stepLine(step)),
        }),
      );
      yield* note("boot returned; closing the kernel's scope");
      return Context.get(context, Kernel.PluginStatuses);
    }),
  );
  yield* note("shutdown returned");
  yield* Console.log("Events, in order:");
  for (const [millis, line] of events)
    yield* Console.log(`  +${((millis - began) / 1000).toFixed(1).padStart(4)}s  ${line}`);
  yield* Console.log("\nStatus table, one row per plugin handed in:");
  const width = Math.max(...statuses.map(({ plugin }) => plugin.definition.api.name.length));
  for (const { plugin, status } of statuses)
    yield* Console.log(
      `  ${plugin.definition.api.name.padEnd(width)}  ${plugin.yields ? "yields " : "       "}  ${
        status._tag === "On"
          ? "on"
          : `off (${status.reason._tag}): ${Kernel.offMessage(status.reason)}`
      }`,
    );
});

await Effect.runPromise(main.pipe(Effect.provide(warnings)));
