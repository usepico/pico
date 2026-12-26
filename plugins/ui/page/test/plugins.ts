// Bundles a test serves from a real pico/server, and the window's Plugins over it and a device store.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type * as Query from "effect/ui/Query";
import * as TodoUi from "@acme/todo/ui";
import { ui } from "@usepico/ui";
import { Daemon, UiPlugin } from "@usepico/ui/client";
import {
  bundlesThrough,
  Connection,
  DaemonLive,
  LayoutLive,
  type OpenRequest,
  type Plugin,
  Plugins,
} from "@usepico/ui-page/front-end";
import { memoryDrafts, noEntries, memoryTabs } from "@usepico/ui/testing";
import { retryNow, serverFileIn } from "./source.ts";

export const sha256Of = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

export const notesText = "// acme/notes\n";
export const textA = "// acme/todo, bundle A\n";
export const textB = "// acme/todo, bundle B\n";

// The bundles a test serves, by text: each of todoTexts is the todo fixture's ui module, which
// records each build and close of its layer under the text's last word, and each import of a text
// is recorded.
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
  return {
    imported,
    events,
    importBundle: (text: string) =>
      Effect.suspend(() => {
        imported.push(text);
        return text in modules ? Effect.succeed(modules[text]) : Effect.fail(`no module ${text}`);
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
) => ({
  default: UiPlugin.define(UiPlugin.api(plugin, {}), {
    features: features as Layer.Layer<never, never, UiPlugin.Services>,
    tabs,
    openers,
  }),
});

export const withUi = { name: "@usepico/ui", definition: ui };

type DaemonShape = Context.Service.Shape<typeof Daemon>;

// The window's Plugins over serverDir's pico/server, with store as its device store, its keys under
// serverDir, and with the window's Daemon changed by daemon when given.
export const pluginsWith = (
  serverDir: string,
  store: Context.Context<KeyValueStore.KeyValueStore>,
  importBundle: (text: string) => Effect.Effect<unknown, string>,
  daemon: (real: DaemonShape) => DaemonShape = (real) => real,
) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(
      Plugins.layer(`${serverDir}/`).pipe(
        Layer.provide(bundlesThrough(importBundle, `${serverDir}/`)),
        Layer.provide(Layer.effect(Daemon, Daemon.useSync(daemon)).pipe(Layer.provide(DaemonLive))),
        Layer.provide([noEntries, memoryDrafts(), memoryTabs()]),
        Layer.provide(Layer.unwrap(Effect.map(Queue.unbounded<OpenRequest>(), LayoutLive))),
        Layer.provideMerge(Connection.layer(serverFileIn(serverDir))),
        Layer.provide(Layer.succeedContext(store)),
      ),
    );
    const { plugins } = Context.get(context, Plugins);
    const { links } = Context.get(context, Connection);
    const linked = (tag: "Connected" | "Disconnected") =>
      links.pipe(
        Stream.filter((link) => link._tag === tag),
        Stream.runHead,
      );
    return {
      plugins,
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
