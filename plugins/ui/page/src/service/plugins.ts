import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Feature from "effect/ui/Feature";
import * as Query from "effect/ui/Query";
import * as QueryPersistence from "effect/ui/QueryPersistence";
import { UiApi } from "@usepico/ui/api";
import { Daemon, Drafts, Entries, Layout, type UiHook, UiPlugin } from "@usepico/ui/client";
import { Connection } from "./connection.ts";
import { loadedFrom } from "./loaded.ts";

// What the window reads of a Feature a plugin lists in its tabs or sidebars. Feature.Any takes no
// Feature whose props are required.
export type OfferedFeature = Pick<Feature.Any, typeof Feature.TypeId | "props">;

type Bundle = (typeof UiApi.actions.list.output.Type)[number];

export type Plugin =
  | (Bundle & {
      readonly _tag: "Loaded";
      readonly context: Context.Context<never>;
      readonly replaces: Context.Context<never>;
      readonly tabs: ReadonlyArray<OfferedFeature>;
      readonly sidebars: ReadonlyArray<OfferedFeature>;
      readonly hooks: ReadonlyArray<UiHook.Handler>;
      readonly stylesheet: string;
      // Keeps the plugin's layer open until the caller's scope closes; false once the plugin has
      // left the list, when its layer is closing.
      readonly hold: Effect.Effect<boolean, never, Scope.Scope>;
    })
  | (Bundle & { readonly _tag: "Broken"; readonly problem: string });

// Imports a bundle's text as an ES module and answers its exports.
export type ImportBundle = (text: string) => Effect.Effect<unknown, string>;

const Listed = Schema.fromJsonString(UiApi.actions.list.output);
const listKey = "bundles";
const textKey = (sha256: string) => `bundle/${sha256}`;
const keyOf = (bundle: Bundle) => `${bundle.plugin} ${bundle.sha256}`;

// Each load of a plugin gets a query cache of its own: a cache keeps the first definition of each
// query name, so a changed bundle in a shared one would get the old bundle's answers and schemas.
// Its persisted answers stay on the device without a limit, so a window that starts while pico/server
// is down shows what it showed last. The cache runs each query with the context it is built in, so
// only the persistence gets the store.
const queriesOf = (bundle: Bundle, store: KeyValueStore.KeyValueStore) =>
  Query.layer().pipe(
    Layer.provide(
      QueryPersistence.layerKvs({
        prefix: bundle.plugin,
        maxAge: Duration.infinity,
        version: bundle.sha256,
      }).pipe(Layer.provide(Layer.succeed(KeyValueStore.KeyValueStore, store))),
    ),
  );

const sha256Of = (text: string) =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).pipe(
    Effect.map((digest) =>
      Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""),
    ),
  );

const checked = (bundle: Bundle) => (text: string) =>
  Effect.flatMap(sha256Of(text), (actual) =>
    actual === bundle.sha256
      ? Effect.succeed(text)
      : Effect.fail(
          `the bundle of ${bundle.plugin} failed its checksum: wanted sha256 ${bundle.sha256} but got ${actual}`,
        ),
  );

const notLoaded = (bundle: Bundle) => (problem: string) =>
  `the ui module of ${bundle.plugin} failed to load: ${problem}`;

// The roots of a plugin hold its layer; once the plugin has left the list no new root may, and the
// layer closes after the last root let go, so no root runs on a closed layer.
const leaseOn = (scope: Scope.Closeable) =>
  Effect.map(Deferred.make<void>(), (idle) => {
    let listed = true;
    let holders = 0;
    const settle = Effect.suspend(() =>
      !listed && holders === 0 ? Deferred.succeed(idle, undefined) : Effect.void,
    );
    return {
      hold: Effect.acquireRelease(
        Effect.sync(() => {
          if (listed) holders += 1;
          return listed;
        }),
        (held) =>
          held
            ? Effect.andThen(
                Effect.sync(() => {
                  holders -= 1;
                }),
                settle,
              )
            : Effect.void,
      ),
      leave: Effect.andThen(
        Effect.sync(() => {
          listed = false;
        }),
        settle,
      ),
      close: Effect.andThen(Deferred.await(idle), Scope.close(scope, Exit.void)),
    };
  });

// scripts/build-plugin.ts exports the CSS of the CSS Modules a ./ui imports under this name.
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

// The plugins whose front-end code the window runs: the bundles pico/ui/list answers, each checked
// against its sha256, imported, and its layer built once for every root that shows its Features.
// The last list, each bundle's text and the plugins' persisted answers stay in the device store
// under keyPrefix, so a window that starts while pico/server is down shows the plugins it showed
// before under the same prefix. The stream starts at the first list the window has.
export class Plugins extends Context.Service<
  Plugins,
  { readonly plugins: Stream.Stream<ReadonlyArray<Plugin>> }
>()("pico/ui-page/Plugins") {
  static readonly layer = (importBundle: ImportBundle, keyPrefix: string) =>
    Layer.effect(
      Plugins,
      Effect.gen(function* () {
        const store = KeyValueStore.prefix(yield* KeyValueStore.KeyValueStore, keyPrefix);
        const state = yield* SubscriptionRef.make<ReadonlyArray<Plugin> | undefined>(undefined);
        const published = SubscriptionRef.changes(state).pipe(
          Stream.filter(Predicate.isNotUndefined),
        );
        // All a bundle's layer is built with. The rest of this layer's context holds the device
        // store, which would let a bundle change or delete what any plugin or session keeps there.
        const services: Context.Context<UiPlugin.Services> = Context.merge(
          Context.pick(
            Clock.Clock,
            Daemon,
            Drafts,
            Entries,
            Layout,
          )(yield* Effect.context<Daemon | Drafts | Entries | Layout>()),
          loadedFrom(published),
        );
        const daemon = yield* Daemon;
        const connection = yield* Connection;
        const outer = yield* Effect.scope;
        const leases = new Map<
          string,
          { readonly leave: Effect.Effect<void>; readonly close: Effect.Effect<void> }
        >();

        // Importing a module runs its top level, so each sha256 is imported once per window and a
        // retry only builds the layer again.
        const imported = new Map<string, Exit.Exit<unknown, string>>();
        const exportsOf = (bundle: Bundle, text: Effect.Effect<string, string>) =>
          Effect.suspend(() => {
            const known = imported.get(bundle.sha256);
            return known === undefined
              ? text.pipe(
                  Effect.flatMap((checkedText) => Effect.exit(importBundle(checkedText))),
                  Effect.tap((exit) => Effect.sync(() => imported.set(bundle.sha256, exit))),
                )
              : Effect.succeed(known);
          }).pipe(Effect.flatMap(Effect.mapError(notLoaded(bundle))));

        const load = (bundle: Bundle, text: Effect.Effect<string, string>) =>
          Effect.gen(function* () {
            const exports = yield* exportsOf(bundle, text);
            const ui = uiPluginOf(bundle.plugin, exports);
            if (typeof ui === "string") return yield* Effect.fail(ui);
            const scope = yield* Scope.fork(outer, "sequential");
            const [context, replaces] = yield* Effect.flatMap(
              Layer.buildWithScope(queriesOf(bundle, store), scope),
              (queries) => {
                const built = (layer: Layer.Layer<never, never, UiPlugin.Services>) =>
                  Layer.buildWithScope(layer, scope).pipe(Effect.provideContext(queries));
                return Effect.all([built(ui.features), built(ui.replaces)]);
              },
            ).pipe(
              Effect.setContext(services),
              Effect.catchCause((cause) =>
                Effect.andThen(
                  Scope.close(scope, Exit.failCause(cause)),
                  Effect.fail(
                    `the ui layer of ${bundle.plugin} failed to build: ${Cause.pretty(cause)}`,
                  ),
                ),
              ),
            );
            const lease = yield* leaseOn(scope);
            leases.set(keyOf(bundle), lease);
            return {
              ...bundle,
              _tag: "Loaded",
              context,
              replaces,
              tabs: ui.tabs,
              sidebars: ui.sidebars,
              hooks: ui.hooks,
              stylesheet: stylesheetOf(exports),
              hold: lease.hold,
            } satisfies Plugin;
          }).pipe(
            Effect.catch((problem) =>
              Effect.succeed<Plugin>({ ...bundle, _tag: "Broken", problem }),
            ),
          );

        // Keeps each listed plugin loaded from the same sha256 and tries the rest again. A plugin
        // that leaves is published as gone first, and its layer closes once its roots let go, before
        // any new layer builds.
        const show = (
          given: ReadonlyArray<Bundle>,
          textOf: (bundle: Bundle) => Effect.Effect<string, string>,
        ) =>
          Effect.gen(function* () {
            const listed = Arr.dedupeWith(given, (a, b) => keyOf(a) === keyOf(b));
            const kept = ((yield* SubscriptionRef.get(state)) ?? []).filter(
              (plugin) =>
                plugin._tag === "Loaded" &&
                listed.some((bundle) => keyOf(bundle) === keyOf(plugin)),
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
            const next = yield* Effect.forEach(listed, (bundle) => {
              const loaded = kept.find((plugin) => keyOf(plugin) === keyOf(bundle));
              return loaded === undefined ? load(bundle, textOf(bundle)) : Effect.succeed(loaded);
            });
            yield* SubscriptionRef.set(state, next);
          });

        const cachedText = (bundle: Bundle) =>
          store.get(textKey(bundle.sha256)).pipe(
            Effect.mapError((error) => error.message),
            Effect.flatMap((text) =>
              text === undefined
                ? Effect.fail(`the bundle of ${bundle.plugin} is not on this device`)
                : checked(bundle)(text),
            ),
          );

        // A stored text that fails its checksum is replaced by the daemon's, checked in turn.
        const fetchedText = (bundle: Bundle) =>
          cachedText(bundle).pipe(
            Effect.catch(() =>
              daemon.call(UiApi.actions.source, { sha256: bundle.sha256 }).pipe(
                Effect.mapError((failed) =>
                  failed._tag === "Failed" ? failed.message : failed.reason,
                ),
                Effect.flatMap(checked(bundle)),
                Effect.tap((text) => Effect.ignore(store.set(textKey(bundle.sha256), text))),
              ),
            ),
          );

        const fromDevice = store.get(listKey).pipe(
          Effect.flatMap((json) =>
            json === undefined ? Effect.succeed([]) : Schema.decodeEffect(Listed)(json),
          ),
          Effect.orElseSucceed(() => []),
          Effect.flatMap((listed) => show(listed, cachedText)),
        );

        const fromDaemon = Effect.gen(function* () {
          const listed = yield* daemon.call(UiApi.actions.list, {});
          yield* Effect.ignore(
            Effect.flatMap(Schema.encodeEffect(Listed)(listed), (json) => store.set(listKey, json)),
          );
          yield* show(listed, fetchedText);
          yield* Effect.ignore(
            Effect.gen(function* () {
              const wanted = new Set(listed.map(({ sha256 }) => textKey(sha256)));
              for (const key of yield* store.keys)
                if (key.startsWith(textKey("")) && !wanted.has(key)) yield* store.remove(key);
            }),
          );
        }).pipe(
          Effect.catch((failed) =>
            Effect.logWarning(
              `pico/ui/list failed: ${failed._tag === "Failed" ? failed.message : failed.reason}`,
            ),
          ),
        );

        // The stored list runs only in a window that starts without pico/server: once connected,
        // pico/server's list decides which modules run at all, as a module's top level cannot be
        // undone.
        const startsOffline = connection.links.pipe(
          Stream.filter((link) => link._tag !== "Connecting"),
          Stream.runHead,
          Effect.map(Option.exists((link) => link._tag === "Disconnected")),
        );

        yield* startsOffline.pipe(
          Effect.flatMap((offline) => (offline ? fromDevice : Effect.void)),
          Effect.andThen(
            connection.links.pipe(
              Stream.filter((link) => link._tag === "Connected"),
              Stream.runForEach(() => fromDaemon),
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
