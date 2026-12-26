import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Feature from "effect/ui/Feature";
import * as Query from "effect/ui/Query";
import * as QueryPersistence from "effect/ui/QueryPersistence";
import {
  Daemon,
  Drafts,
  Entries,
  FolderDialog,
  Layout,
  Tabs,
  type UiHook,
  UiPlugin,
} from "@usepico/ui/client";
import { Connection } from "./connection.ts";
import { leaseOn } from "./lease.ts";
import { loadedFrom } from "./loaded.ts";
import { type Listed, type PluginCode, PluginSource } from "./plugin-source.ts";

// What the window reads of a Feature a plugin lists in its tabs or sidebars. Feature.Any takes no
// Feature whose props are required.
export type OfferedFeature = Pick<Feature.Any, typeof Feature.TypeId | "props">;

export type Plugin =
  | {
      readonly _tag: "Loaded";
      readonly plugin: string;
      // Names the plugin's code, and stays while the code does.
      readonly id: string;
      readonly context: Context.Context<never>;
      readonly replaces: Context.Context<never>;
      readonly tabs: ReadonlyArray<OfferedFeature>;
      readonly openers: Stream.Stream<ReadonlyArray<UiPlugin.Opener>>;
      readonly sidebars: ReadonlyArray<OfferedFeature>;
      readonly hooks: ReadonlyArray<UiHook.Handler>;
      readonly stylesheet: string;
      // Keeps the plugin's layer open until the caller's scope closes; false once the plugin has
      // left the list, when its layer is closing.
      readonly hold: Effect.Effect<boolean, never, Scope.Scope>;
    }
  | { readonly _tag: "Broken"; readonly plugin: string; readonly problem: string };

const keyOf = ({ plugin, id }: { readonly plugin: string; readonly id: string }) =>
  `${plugin} ${id}`;

const isCode = (listed: Listed): listed is PluginCode => listed._tag === "Code";

// Each load of a plugin gets a query cache of its own: a cache keeps the first definition of each
// query name, so changed code in a shared one would get the old code's answers and schemas.
// Its persisted answers stay on the device without a limit, so a window that starts while pico/server
// is down shows what it showed last. The cache runs each query with the context it is built in, so
// only the persistence gets the store.
const queriesOf = ({ plugin, id }: PluginCode, store: KeyValueStore.KeyValueStore) =>
  Query.layer().pipe(
    Layer.provide(
      QueryPersistence.layerKvs({
        prefix: plugin,
        maxAge: Duration.infinity,
        version: id,
      }).pipe(Layer.provide(Layer.succeed(KeyValueStore.KeyValueStore, store))),
    ),
  );

// The build of a ./ui exports the CSS of its CSS Modules under this name.
const stylesheetOf = (exports: unknown) =>
  Predicate.hasProperty(exports, "pico/ui/stylesheet") &&
  typeof exports["pico/ui/stylesheet"] === "string"
    ? exports["pico/ui/stylesheet"]
    : "";

const uiPluginOf = (plugin: string, exports: unknown): UiPlugin.Defined | string => {
  const defined = Predicate.hasProperty(exports, "default") ? exports.default : undefined;
  if (!UiPlugin.isDefined(defined))
    return `the ui module of ${plugin} does not provide a default export made by UiPlugin.define`;
  if (defined.api.name !== plugin)
    return `the ui module of ${plugin} declares its plugin as ${defined.api.name}, but ${plugin} registered it`;
  return defined;
};

type Loaded = Extract<Plugin, { readonly _tag: "Loaded" }>;

export const loadedByName = (plugins: ReadonlyArray<Plugin>): ReadonlyArray<Loaded> =>
  plugins
    .filter((plugin) => plugin._tag === "Loaded")
    .toSorted((a, b) => (a.plugin < b.plugin ? -1 : a.plugin > b.plugin ? 1 : 0));

// The plugins whose front-end code the window runs: those the shell's source lists, each imported, and
// its layer built once for every root that shows its Features. Their persisted answers stay in the device
// store under keyPrefix, so a window that starts while pico/server is down shows what it showed before
// under the same prefix. The stream starts at the first list the window has.
export class Plugins extends Context.Service<
  Plugins,
  { readonly plugins: Stream.Stream<ReadonlyArray<Plugin>> }
>()("pico/ui-page/Plugins") {
  static readonly layer = (keyPrefix: string) =>
    Layer.effect(
      Plugins,
      Effect.gen(function* () {
        const store = KeyValueStore.prefix(yield* KeyValueStore.KeyValueStore, keyPrefix);
        const state = yield* SubscriptionRef.make<ReadonlyArray<Plugin> | undefined>(undefined);
        const published = SubscriptionRef.changes(state).pipe(
          Stream.filter(Predicate.isNotUndefined),
        );
        // All a plugin's layer is built with. The rest of this layer's context holds the device
        // store, which would let a plugin change or delete what any plugin or session keeps there.
        const services: Context.Context<UiPlugin.Services> = Context.merge(
          Context.pick(
            Clock.Clock,
            Daemon,
            Drafts,
            Entries,
            Layout,
            Tabs,
          )(yield* Effect.context<Daemon | Drafts | Entries | Layout | Tabs>()),
          loadedFrom(published),
        ).pipe(Context.add(FolderDialog, yield* FolderDialog));
        const source = yield* PluginSource;
        const connection = yield* Connection;
        const outer = yield* Effect.scope;
        const leases = new Map<
          string,
          { readonly leave: Effect.Effect<void>; readonly close: Effect.Effect<void> }
        >();

        const load = (code: PluginCode) =>
          Effect.gen(function* () {
            const { plugin, id } = code;
            const exports = yield* code.load;
            const ui = uiPluginOf(plugin, exports);
            if (typeof ui === "string") return yield* Effect.fail(ui);
            const scope = yield* Scope.fork(outer, "sequential");
            const [context, replaces, openers] = yield* Effect.flatMap(
              Layer.buildWithScope(queriesOf(code, store), scope),
              (queries) => {
                const built = (layer: Layer.Layer<never, never, UiPlugin.Services>) =>
                  Layer.buildWithScope(layer, scope).pipe(Effect.provideContext(queries));
                return Effect.all([
                  built(ui.features),
                  built(ui.replaces),
                  Effect.succeed(
                    Stream.provideContext(ui.openers, Context.merge(services, queries)),
                  ),
                ]);
              },
            ).pipe(
              Effect.setContext(services),
              Effect.catchCause((cause) =>
                Effect.andThen(
                  Scope.close(scope, Exit.failCause(cause)),
                  Effect.fail(`the ui layer of ${plugin} failed to build: ${Cause.pretty(cause)}`),
                ),
              ),
            );
            const lease = yield* leaseOn(scope);
            leases.set(keyOf(code), lease);
            return {
              _tag: "Loaded",
              plugin,
              id,
              context,
              replaces,
              tabs: ui.tabs,
              openers,
              sidebars: ui.sidebars,
              hooks: ui.hooks,
              stylesheet: stylesheetOf(exports),
              hold: lease.hold,
            } satisfies Plugin;
          }).pipe(
            Effect.catch((problem) =>
              Effect.succeed<Plugin>({ _tag: "Broken", plugin: code.plugin, problem }),
            ),
          );

        // Keeps each listed plugin loaded from the same code and tries the rest again. A plugin that
        // leaves is published as gone first, and its layer closes once its roots let go, before any new
        // layer builds.
        const show = (given: ReadonlyArray<Listed>) =>
          Effect.gen(function* () {
            const listed = Arr.dedupeWith(
              given,
              (a, b) => isCode(a) && isCode(b) && keyOf(a) === keyOf(b),
            );
            const wanted = new Set(listed.filter(isCode).map(keyOf));
            const kept = ((yield* SubscriptionRef.get(state)) ?? []).filter(
              (plugin): plugin is Loaded => plugin._tag === "Loaded" && wanted.has(keyOf(plugin)),
            );
            const leaving = [...leases].filter(
              ([key]) => !kept.some((loaded) => keyOf(loaded) === key),
            );
            for (const [key, lease] of leaving) {
              leases.delete(key);
              yield* lease.leave;
            }
            if (leaving.length > 0) yield* SubscriptionRef.set(state, kept);
            for (const [, lease] of leaving) yield* lease.close;
            const next = yield* Effect.forEach(listed, (each) => {
              if (each._tag === "Broken") return Effect.succeed(each);
              const loaded = kept.find((plugin) => keyOf(plugin) === keyOf(each));
              return loaded === undefined ? load(each) : Effect.succeed(loaded);
            });
            yield* SubscriptionRef.set(state, next);
          });

        const fromLast = Effect.flatMap(source.last, show);

        const fromPico = source.now.pipe(
          Effect.flatMap(show),
          Effect.catch((failed) =>
            failed._tag === "Failed" && failed.mayHaveRun !== true
              ? Effect.logWarning(`pico did not list its plugins: ${failed.message}`)
              : // pico went before it answered, as one whose start failed does.
                Effect.flatMap(SubscriptionRef.get(state), (shown) =>
                  shown === undefined ? fromLast : Effect.void,
                ),
          ),
        );

        // The last plugins run only in a window that starts without pico/server: once connected,
        // pico decides which modules run at all, as a module's top level cannot be undone.
        const startsOffline = connection.links.pipe(
          Stream.filter((link) => link._tag !== "Connecting"),
          Stream.runHead,
          Effect.map(Option.exists((link) => link._tag === "Disconnected")),
        );

        yield* startsOffline.pipe(
          Effect.flatMap((offline) => (offline ? fromLast : Effect.void)),
          Effect.andThen(
            connection.links.pipe(
              Stream.filter((link) => link._tag === "Connected"),
              Stream.runForEach(() => fromPico),
            ),
          ),
          Effect.forkScoped,
        );
        return Plugins.of({
          plugins: published,
        });
      }),
    );
}
