// Bundles a test serves from a real pico/server, and the window's Plugins over it and a device store.
import * as Context from "effect/Context";
import type * as Exit from "effect/Exit";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type * as Query from "effect/ui/Query";
import * as TodoUi from "@acme/todo/ui";
import { UiPlugin } from "@usepico/ui/client";
import {
  Connection,
  CopyStore,
  DaemonLive,
  LayoutLive,
  OpenRequestsLive,
  ShellCommands,
  ShellCommandsLive,
  ShellOpeners,
  ShellOpenersLive,
  type Listed,
  notLoaded,
  type OpenRequest,
  type Plugin,
  PluginSource,
  Plugins,
} from "@usepico/ui-page/front-end";
import {
  type Kept,
  memoryCopiesOver,
  memoryDrafts,
  memoryTabs,
  LinesLive,
  noEntries,
} from "@usepico/ui/testing";
import { retryNow, serverFileIn } from "./source.ts";

export const sha256Of = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

export const notesText = "// acme/notes\n";
export const textA = "// acme/todo, bundle A\n";
export const textB = "// acme/todo, bundle B\n";

// The ui modules a test has, by text: each of todoTexts is the todo fixture's ui module, which records each
// build and close of its layer under the text's last word, and each import of a text is recorded. A text is
// imported once, as the module of a page is.
export const bundles = (
  todoTexts: ReadonlyArray<string>,
  others: Readonly<Record<string, unknown>> = {},
) => {
  const imported: Array<string> = [];
  const events: Array<string> = [];
  const todo = (text: string) => {
    const name = text.trim().split(" ").at(-1);
    return uiModule(
      "acme/todo",
      Layer.merge(
        TodoUi.default.features,
        Layer.effectDiscard(
          Effect.acquireRelease(
            Effect.sync(() => {
              events.push(`build ${name}`);
            }),
            () =>
              Effect.sync(() => {
                events.push(`close ${name}`);
              }),
          ),
        ),
      ),
      TodoUi.default.tabs,
    );
  };
  const modules: Readonly<Record<string, unknown>> = {
    ...Object.fromEntries(todoTexts.map((text) => [text, todo(text)])),
    [notesText]: uiModule("acme/notes", Layer.empty),
    ...others,
  };
  const memo = new Map<string, Promise<Exit.Exit<unknown, string>>>();
  return {
    imported,
    events,
    importBundle: (text: string): Effect.Effect<unknown, string> =>
      Effect.suspend(() => {
        let done = memo.get(text);
        if (done === undefined) {
          imported.push(text);
          done = Effect.runPromiseExit(
            text in modules ? Effect.succeed(modules[text]) : Effect.fail(`no module ${text}`),
          );
          memo.set(text, done);
        }
        return Effect.flatten(Effect.promise(() => done));
      }),
  };
};

// What a source lists: a plugin and the text of its ui module, which names its id.
export interface Entry {
  readonly plugin: string;
  readonly text: string;
}

// A PluginSource whose list the test sets, and the list it answered last, for a window that starts without pico.
export const listing = (importBundle: (text: string) => Effect.Effect<unknown, string>) => {
  let now: ReadonlyArray<Entry> = [];
  let last: ReadonlyArray<Entry> = [];
  let asked = 0;
  const codes = (entries: ReadonlyArray<Entry>): ReadonlyArray<Listed> =>
    entries.map(({ plugin, text }) => ({
      _tag: "Code",
      plugin,
      id: sha256Of(text),
      load: Effect.mapError(importBundle(text), notLoaded(plugin)),
    }));
  return {
    // How many times the window asked for the list.
    asked: () => asked,
    set: (entries: ReadonlyArray<Entry>) => {
      now = entries;
    },
    layer: Layer.succeed(PluginSource, {
      now: Effect.sync(() => {
        asked += 1;
        last = now;
        return codes(now);
      }),
      last: Effect.sync(() => codes(last)),
    }),
  };
};

// A ui module as the build of a plugin's ./ui entry exports it. The window gives each plugin's layer
// a Query cache of its own, which UiPlugin.Services leaves out.
export const uiModule = (
  plugin: string,
  features: Layer.Layer<never, never, UiPlugin.Services | Query.Cache>,
  tabs: UiPlugin.Implementation<UiPlugin.Api>["tabs"] = [],
  openers: NonNullable<UiPlugin.Implementation<UiPlugin.Api>["openers"]> = Stream.empty,
  commands: ReadonlyArray<UiPlugin.Command<`${string}/${string}`>> = [],
  presets: ReadonlyArray<UiPlugin.Preset & { readonly id: `${string}/${string}` }> = [],
) => ({
  default: UiPlugin.define(UiPlugin.api(plugin, {}), {
    features: features as Layer.Layer<never, never, UiPlugin.Services>,
    tabs,
    openers,
    commands,
    presets,
  }),
});

// The copies each plugin keeps, by plugin name and key, in a CopyStore with no database.
export const copiesByPlugin = () => {
  const held = new Map<string, Map<string, Map<string, Kept>>>();
  return {
    held,
    layer: Layer.succeed(
      CopyStore,
      CopyStore.of({
        of: (plugin) => {
          const own = held.get(plugin) ?? new Map<string, Map<string, Kept>>();
          held.set(plugin, own);
          return memoryCopiesOver(own);
        },
      }),
    ),
  };
};

// The window's Plugins over serverDir's pico/server for its connection, store as its device store, its keys
// under serverDir, and source for its plugins.
export const pluginsWith = (
  serverDir: string,
  store: Context.Context<KeyValueStore.KeyValueStore>,
  source: Layer.Layer<PluginSource>,
  copies: Layer.Layer<CopyStore> = copiesByPlugin().layer,
) =>
  Effect.gen(function* () {
    const requests = yield* Queue.unbounded<OpenRequest>();
    const context = yield* Layer.build(
      Plugins.layer(`${serverDir}/`).pipe(
        Layer.provide(source),
        Layer.provide(DaemonLive),
        Layer.provide([
          Layer.provideMerge(LinesLive, Layer.merge(noEntries, memoryDrafts())),
          memoryTabs(),
          copies,
        ]),
        Layer.provide(Layer.merge(LayoutLive(requests), OpenRequestsLive(requests))),
        Layer.provideMerge(ShellCommandsLive),
        Layer.provideMerge(ShellOpenersLive),
        Layer.provideMerge(Connection.layer(serverFileIn(serverDir))),
        Layer.provide(Layer.succeedContext(store)),
      ),
    );
    const { plugins, settled: handlersSettled } = Context.get(context, Plugins);
    const { links } = Context.get(context, Connection);
    const linked = (tag: "Connected" | "Disconnected") =>
      links.pipe(
        Stream.filter((link) => link._tag === tag),
        Stream.runHead,
      );
    return {
      plugins,
      // Ends once the window is connected to pico/server, or at once if it already is.
      connected: linked("Connected"),
      // Ends when the plugins have loaded and their Streams of handlers have given a first list.
      handlersSettled,
      // What commands of the plugins asked the window to open.
      requests,
      // The commands the shell offers.
      shell: Context.get(context, ShellCommands),
      // The openers the shell hands to the plugins.
      openers: Context.get(context, ShellOpeners),
      // The first list of plugins the window publishes.
      first: plugins.pipe(Stream.runHead, Effect.map(Option.getOrThrow)),
      // Waits for the first list of plugins that passes check.
      until: (check: (plugins: ReadonlyArray<Plugin>) => boolean) =>
        plugins.pipe(Stream.filter(check), Stream.runHead, Effect.map(Option.getOrThrow)),
      // After pico/server stops, starts it with start and waits for the window to connect again.
      reconnect: <A, E, R>(start: Effect.Effect<A, E, R>) =>
        Effect.gen(function* () {
          yield* linked("Disconnected");
          yield* start;
          yield* retryNow;
          yield* linked("Connected");
        }),
    };
  });

export const deviceStore = Layer.build(KeyValueStore.layerMemory);

// Lets the other fibers run until check holds, or a thousand times: a plugin's layer closes after
// the list without it is published.
export const settled = (check: () => boolean) =>
  Effect.yieldNow.pipe(Effect.repeat({ until: check, times: 1_000 }));

export const loadedFrom = (plugin: string, sha256: string) => (plugins: ReadonlyArray<Plugin>) =>
  plugins.find((p) => p.plugin === plugin && p._tag === "Loaded" && p.id === sha256);

export const loaded = (plugin: string, sha256: string) => (plugins: ReadonlyArray<Plugin>) =>
  loadedFrom(plugin, sha256)(plugins) !== undefined;

export const problems = (plugins: ReadonlyArray<Plugin>) =>
  plugins.map((plugin) => (plugin._tag === "Broken" ? plugin.problem : plugin._tag));

// What a ui module's layer offers a test that asks for it with the context the layer was built in, as a
// plugin's Features read their queries.
export class Review extends Context.Service<Review, Effect.Effect<unknown>>()("test/Review") {}

export const reviewOf = (plugin: Plugin | undefined) =>
  plugin?._tag === "Loaded"
    ? Context.get(plugin.context as Context.Context<Review>, Review)
    : Effect.die("not loaded");

// A ui module whose layer holds what UiPlugin.LoadFailures tells the window's plugins.
export class Failures extends Context.Service<
  Failures,
  Stream.Stream<ReadonlyArray<UiPlugin.LoadFailure>>
>()("test/Failures") {}

export const failureReader = uiModule(
  "acme/reader",
  Layer.effect(Failures, Effect.service(UiPlugin.LoadFailures)),
);

// The first list of load failures a loaded plugin's context tells that passes check.
export const failuresWhere = (
  plugins: ReadonlyArray<Plugin>,
  check: (failures: ReadonlyArray<UiPlugin.LoadFailure>) => boolean,
) => {
  const reader = plugins.find((plugin) => plugin.plugin === "acme/reader");
  return reader?._tag === "Loaded"
    ? Context.get(reader.context as Context.Context<Failures>, Failures).pipe(
        Stream.filter(check),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      )
    : Effect.die("acme/reader is not loaded");
};
