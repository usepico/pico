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
const RingA = Plugin.api("acme/ring-a", {});
const RingB = Plugin.api("acme/ring-b", {});
const RingC = Plugin.api("acme/ring-c", {});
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

const plugins: ReadonlyArray<Kernel.Enabled["definition"]> = [
  todo,
  todoTidy,
  todoStats,
  dispatch,
  Plugin.define(CycleA, { requires: [CycleB], setup: traced("acme/cycle-a") }),
  Plugin.define(CycleB, { requires: [CycleA], setup: traced("acme/cycle-b") }),
  Plugin.define(CycleReport, { requires: [CycleA], setup: traced("acme/cycle-report") }),
  Plugin.define(RingA, { requires: [RingB], setup: traced("acme/ring-a") }),
  Plugin.define(RingB, { requires: [RingA, RingC], setup: traced("acme/ring-b") }),
  Plugin.define(RingC, { requires: [RingB], setup: traced("acme/ring-c") }),
  Plugin.define(Flaky, {
    setup: traced("acme/flaky", { setup: Effect.fail("the config server is unreachable") }),
  }),
  Plugin.define(FlakyReport, { requires: [Flaky], setup: traced("acme/flaky-report") }),
  Plugin.define(Slow, { setup: traced("acme/slow", { setup: Effect.never }) }),
  Plugin.define(First, { setup: traced("acme/first", { started: { before: [Eager.name] } }) }),
  eager,
  Plugin.define(EagerPanel, { requires: [Eager], setup: traced("acme/eager-panel") }),
  Plugin.define(BrokenStart, {
    setup: traced("acme/broken-start", {
      started: {},
      onStarted: Effect.fail("the cache is cold"),
    }),
  }),
  Plugin.define(SlowStart, {
    setup: traced("acme/slow-start", {
      started: { timeout: Duration.seconds(1) },
      onStarted: Effect.sleep("5 seconds"),
    }),
  }),
  Plugin.define(Twin, { setup: traced("acme/twin (1)") }),
  Plugin.define(Twin, { setup: traced("acme/twin (2)") }),
  { ...impostor, api: { ...impostor.api, name: KernelApi.name } },
  Plugin.define(Render, {
    setup: () => Effect.andThen(traced("acme/render")(), Effect.succeed({ show: hidden })),
  }),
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
          plugins: plugins.map((definition) => ({
            definition,
            settings: {},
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
      `  ${plugin.definition.api.name.padEnd(width)}  ${
        status._tag === "On"
          ? "on"
          : `off (${status.reason._tag}): ${Kernel.offMessage(status.reason)}`
      }`,
    );
});

await Effect.runPromise(main.pipe(Effect.provide(warnings)));
