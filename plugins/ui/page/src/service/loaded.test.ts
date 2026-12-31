import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Scheduler from "effect/Scheduler";
import * as Schema from "effect/Schema";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Feature from "effect/ui/Feature";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Links, Theme, UiPlugin, type UiHook } from "@usepico/ui/client";
import {
  type Plugin,
  ShellCommands,
  ShellCommandsLive,
  ShellOpenersLive,
} from "@usepico/ui-page/front-end";
import { loadedFromShell } from "@usepico/ui-page/testing";

const loadedPlugin = (
  plugin: string,
  hooks: UiPlugin.Handlers,
  tabs: Extract<Plugin, { readonly _tag: "Loaded" }>["tabs"] = [],
): Plugin => ({
  _tag: "Loaded",
  plugin,
  id: plugin,
  context: Context.empty(),
  replaces: Context.empty(),
  tabs,
  openers: Stream.empty,
  sidebars: [],
  titles: [],
  marks: [],
  hooks,
  commands: [],
  presets: [],
  bar: [],
  stylesheet: "",
  hold: Effect.succeed(true),
});

const marking = (name: string): UiHook.Handler =>
  Theme.on("filter", (tokens) => ({ ...tokens, background: { light: name, dark: name } }));

const namesIn = (contributions: UiPlugin.Contributions) =>
  contributions.handlers.map(({ plugin }) => plugin);

const firstNames = (changes: Stream.Stream<UiPlugin.Contributions>) =>
  Stream.runHead(changes).pipe(Effect.map(Option.map(namesIn)));

// The window's Loaded service over a list of plugins held in a ref, in the test's scope.
const windowOver = (initial: ReadonlyArray<Plugin>) =>
  Effect.gen(function* () {
    const list = yield* SubscriptionRef.make(initial);
    const context = yield* Layer.build(
      Layer.effectContext(loadedFromShell(SubscriptionRef.changes(list))).pipe(
        Layer.provideMerge(Layer.mergeAll(ShellCommandsLive, ShellOpenersLive)),
      ),
    );
    return {
      list,
      commands: Context.get(context, ShellCommands),
      loaded: Context.get(context, UiPlugin.Loaded),
    };
  });

const link = { href: "acme:1", base: null, target: null };

// The plugin a Links hook run gives to a link nobody has claimed, and how often its handler ran.
const claiming = (name: string) => {
  const ran = { count: 0 };
  const hooks = [
    Links.on("init", (given) => {
      ran.count += 1;
      return { ...given, target: { feature: `${name}/page`, props: {} } };
    }),
  ];
  return { ran, hooks };
};

class Bad extends Feature.Service<Bad>()("acme/bad/view", {
  props: Schema.declare((_input: unknown): _input is {} => {
    throw new Error("bad props");
  }),
}) {}

const startsOfTwentyRuns = Effect.gen(function* () {
  let starts = 0;
  const counting = Stream.unwrap(
    Effect.sync(() => {
      starts += 1;
      return Stream.make(claiming("acme/counting").hooks);
    }),
  );
  const { loaded } = yield* windowOver([loadedPlugin("acme/counting", counting)]);
  const run = yield* Links.runner.pipe(Effect.provideService(UiPlugin.Loaded, loaded));
  const targets = yield* Effect.forEach(
    Array.from({ length: 20 }),
    () => run(Stream.succeed(link)).pipe(Stream.runHead),
    { concurrency: "unbounded" },
  );
  expect(targets.map(Option.map((given) => given.target?.feature))).toStrictEqual(
    Array.from({ length: 20 }, () => Option.some("acme/counting/page")),
  );
  return starts;
}).pipe(Effect.scoped);

it.effect("starts the hooks Stream of a plugin once for twenty link runs", () =>
  Effect.map(startsOfTwentyRuns, (starts) => expect(starts).toBe(1)),
);

it.effect("starts it once when the runs yield to each other every twenty steps", () =>
  startsOfTwentyRuns.pipe(
    Effect.provideService(Scheduler.MaxOpsBeforeYield, 20),
    Effect.map((starts) => expect(starts).toBe(1)),
  ),
);

it.effect("gives a reader that starts after a new list of plugins the new handlers first", () =>
  Effect.gen(function* () {
    const { loaded, list } = yield* windowOver([loadedPlugin("acme/a", [marking("A")])]);
    expect(yield* firstNames(loaded.changes)).toStrictEqual(Option.some(["acme/a"]));
    yield* SubscriptionRef.set(list, [loadedPlugin("acme/b", [marking("B")])]);
    expect(yield* firstNames(loaded.changes)).toStrictEqual(Option.some(["acme/b"]));
    yield* SubscriptionRef.set(list, [loadedPlugin("acme/a", [marking("A")])]);
    expect(yield* firstNames(loaded.changes)).toStrictEqual(Option.some(["acme/a"]));
  }).pipe(Effect.scoped),
);

it.effect("does not run a handler of a plugin that has left for a link run that starts after", () =>
  Effect.gen(function* () {
    const old = claiming("acme/old");
    const { loaded, list } = yield* windowOver([loadedPlugin("acme/old", old.hooks)]);
    const run = yield* Links.runner.pipe(Effect.provideService(UiPlugin.Loaded, loaded));
    yield* run(Stream.succeed(link)).pipe(Stream.runHead);
    const before = old.ran.count;
    yield* SubscriptionRef.set(list, [loadedPlugin("acme/new", claiming("acme/new").hooks)]);
    const given = yield* run(Stream.succeed(link)).pipe(Stream.runHead);
    expect(Option.map(given, (each) => each.target?.feature)).toStrictEqual(
      Option.some("acme/new/page"),
    );
    expect(old.ran.count).toBe(before);
  }).pipe(Effect.scoped),
);

it.effect("gives a reader the new list after a list whose contributions could not be built", () =>
  Effect.gen(function* () {
    const { loaded, list } = yield* windowOver([loadedPlugin("acme/ok", [marking("O")])]);
    expect(yield* firstNames(loaded.changes)).toStrictEqual(Option.some(["acme/ok"]));
    yield* SubscriptionRef.set(list, [loadedPlugin("acme/bad", [marking("X")], [Bad])]);
    const failed = yield* Stream.runHead(loaded.changes).pipe(Effect.exit);
    expect(Exit.isFailure(failed)).toBe(true);
    yield* SubscriptionRef.set(list, [loadedPlugin("acme/next", [marking("N")])]);
    expect(yield* firstNames(loaded.changes)).toStrictEqual(Option.some(["acme/next"]));
  }).pipe(Effect.scoped),
);

it.effect("gives a reader each list a plugin's Stream gives, once and in order", () =>
  Effect.gen(function* () {
    const given = yield* SubscriptionRef.make<ReadonlyArray<UiHook.Handler>>([]);
    const { loaded } = yield* windowOver([
      loadedPlugin("acme/live", SubscriptionRef.changes(given)),
      loadedPlugin("acme/fixed", [marking("F")]),
    ]);
    const seen: Array<ReadonlyArray<string>> = [];
    yield* loaded.changes.pipe(
      Stream.take(3),
      Stream.runForEach((next) =>
        Effect.suspend(() => {
          seen.push(namesIn(next));
          if (seen.length === 1) return SubscriptionRef.set(given, [marking("L")]);
          if (seen.length === 2) return SubscriptionRef.set(given, [marking("L"), marking("M")]);
          return Effect.void;
        }),
      ),
    );
    expect(seen).toStrictEqual([
      ["acme/fixed"],
      ["acme/live", "acme/fixed"],
      ["acme/live", "acme/live", "acme/fixed"],
    ]);
  }).pipe(Effect.scoped),
);

it.effect("keeps what a plugin's Stream gave before it ended, and the handlers of the others", () =>
  Effect.gen(function* () {
    const { loaded } = yield* windowOver([
      loadedPlugin("acme/ends", Stream.make([marking("E")])),
      loadedPlugin("acme/fixed", [marking("F")]),
    ]);
    expect(yield* firstNames(loaded.changes)).toStrictEqual(
      Option.some(["acme/ends", "acme/fixed"]),
    );
  }).pipe(Effect.scoped),
);

it.effect("gives a reader of a closed window what a reader of an open one gets", () =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const { loaded } = yield* windowOver([loadedPlugin("acme/fixed", [marking("F")])]).pipe(
      Scope.provide(scope),
    );
    yield* Scope.close(scope, Exit.void);
    expect(yield* firstNames(loaded.changes)).toStrictEqual(Option.some(["acme/fixed"]));
  }).pipe(Effect.scoped),
);

it.effect(
  "gives a reader one value for each change of the list, a plugin's handlers or the commands",
  () =>
    Effect.gen(function* () {
      const given = yield* SubscriptionRef.make<ReadonlyArray<UiHook.Handler>>([]);
      const { loaded, list, commands } = yield* windowOver([
        loadedPlugin("acme/live", SubscriptionRef.changes(given)),
      ]);
      const command = (id: string): UiPlugin.Ready => ({
        plugin: "pico/shell",
        id,
        label: id,
        run: Effect.void,
      });
      const steps = [
        SubscriptionRef.set(given, [marking("L")]),
        SubscriptionRef.set(commands, [command("one")]),
        SubscriptionRef.set(list, [loadedPlugin("acme/other", [marking("O")])]),
        SubscriptionRef.set(commands, [command("two")]),
      ];
      const seen: Array<string> = [];
      yield* loaded.changes.pipe(
        Stream.take(5),
        Stream.runForEach((next) =>
          Effect.suspend(() => {
            seen.push(`${namesIn(next).join("+")}|${next.commands.map(({ id }) => id).join("+")}`);
            return steps[seen.length - 1] ?? Effect.void;
          }),
        ),
      );
      expect(seen).toStrictEqual([
        "|",
        "acme/live|",
        "acme/live|one",
        "acme/other|one",
        "acme/other|two",
      ]);
    }).pipe(Effect.scoped),
);
