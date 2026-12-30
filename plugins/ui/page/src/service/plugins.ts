import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberHandle from "effect/FiberHandle";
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
import type { OwnMark, OwnTitle } from "../titles.ts";
import { Connection } from "./connection.ts";
import { leaseOn } from "./lease.ts";
import { readyCommands } from "./contributions/commands.ts";
import { stylesheetOf, uiPluginOf } from "./contributions/module.ts";
import { readyPickers, type ReadyPicker } from "./contributions/pickers.ts";
import { readyPresets, type ReadyPreset } from "./contributions/presets.ts";
import { loadedFrom } from "./contributions/loaded.ts";
import { OpenRequests } from "./contributions/open-requests.ts";
import { ShellCommands, ShellOpeners } from "./contributions/shell-commands.ts";
import { isCode, keyOf, type Listed, type PluginCode, PluginSource } from "./plugin-source.ts";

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
      readonly titles: ReadonlyArray<OwnTitle>;
      readonly marks: ReadonlyArray<OwnMark>;
      readonly hooks: ReadonlyArray<UiHook.Handler>;
      readonly commands: ReadonlyArray<UiPlugin.Ready>;
      readonly pickers: ReadonlyArray<ReadyPicker>;
      readonly presets: ReadonlyArray<ReadyPreset>;
      readonly bar: ReadonlyArray<OfferedFeature>;
      readonly stylesheet: string;
      // Keeps the plugin's layer open until the caller's scope closes; false once the plugin has
      // left the list, when its layer is closing.
      readonly hold: Effect.Effect<boolean, never, Scope.Scope>;
    }
  // loading is "brief" while the code of a plugin that was just replaced loads, "slow" once that took
  // over half a second, and false once the plugin has failed for good. Only "slow" is worth telling.
  | {
      readonly _tag: "Broken";
      readonly plugin: string;
      readonly problem: string;
      readonly loading: false | "brief" | "slow";
    };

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

type Loaded = Extract<Plugin, { readonly _tag: "Loaded" }>;

// How long the plugins that have loaded wait for the rest. Every root starts again when a plugin with a
// Feature joins later, so they show together, and the late ones together after them.
const together = Duration.millis(500);

// How long a plugin has to load before the window goes on without it.
const limit = Duration.seconds(10);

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
          loadedFrom(
            published,
            SubscriptionRef.changes(yield* ShellCommands),
            SubscriptionRef.changes(yield* ShellOpeners),
          ),
        ).pipe(Context.add(FolderDialog, yield* FolderDialog));
        const source = yield* PluginSource;
        const connection = yield* Connection;
        const outer = yield* Effect.scope;
        const leases = new Map<
          string,
          {
            readonly plugin: string;
            readonly leave: Effect.Effect<void>;
            readonly close: Effect.Effect<void>;
          }
        >();
        // The end of the last layer of each plugin that left, which its next one waits for.
        const closing = new Map<string, Fiber.Fiber<void>>();

        const build = ({
          code,
          exports,
          ui,
          scope,
        }: {
          readonly code: PluginCode;
          readonly exports: unknown;
          readonly ui: UiPlugin.Defined;
          readonly scope: Scope.Closeable;
        }) =>
          Effect.gen(function* () {
            const { plugin, id } = code;
            const last = closing.get(plugin);
            if (last !== undefined) yield* Fiber.await(last);
            const [context, replaces, openers, titles, marks, own] = yield* Effect.flatMap(
              Layer.buildWithScope(queriesOf(code, store), scope),
              (queries) => {
                const built = (layer: Layer.Layer<never, never, UiPlugin.Services>) =>
                  Layer.buildWithScope(layer, scope).pipe(Effect.provideContext(queries));
                const own = Context.merge(services, queries);
                return Effect.all([
                  built(ui.features),
                  built(ui.replaces),
                  Effect.succeed(Stream.provideContext(ui.openers, own)),
                  Effect.succeed(
                    ui.titles.map(({ key, of }): OwnTitle => ({
                      key,
                      of:
                        typeof of === "string"
                          ? of
                          : (props) => Stream.provideContext(of(props), own),
                    })),
                  ),
                  Effect.succeed(
                    ui.marks.map(({ key, of }): OwnMark => ({
                      key,
                      of: (props) => Stream.provideContext(of(props), own),
                    })),
                  ),
                  Effect.succeed(own),
                ]);
              },
            ).pipe(
              Effect.setContext(services),
              Effect.catchCause((cause) =>
                Effect.fail(`the ui layer of ${plugin} failed to build: ${Cause.pretty(cause)}`),
              ),
            );
            const lease = yield* leaseOn(scope);
            leases.set(keyOf(code), { plugin, ...lease });
            return {
              _tag: "Loaded",
              plugin,
              id,
              context,
              replaces,
              tabs: ui.tabs,
              openers,
              sidebars: ui.sidebars,
              titles,
              marks,
              hooks: ui.hooks,
              commands: readyCommands(plugin, ui, lease.hold, own, yield* OpenRequests),
              pickers: readyPickers(plugin, ui, lease.hold, own),
              presets: readyPresets(plugin, ui, lease.hold, own),
              bar: ui.bar,
              stylesheet: stylesheetOf(exports),
              hold: lease.hold,
            } satisfies Plugin;
          }).pipe(Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))));

        const load = (code: PluginCode) =>
          Effect.gen(function* () {
            const exports = yield* code.load;
            const ui = uiPluginOf(code.plugin, exports);
            if (typeof ui === "string") return yield* Effect.fail(ui);
            const scope = yield* Scope.fork(outer, "sequential");
            return yield* build({ code, exports, ui, scope });
          }).pipe(
            Effect.catch((problem) =>
              Effect.succeed<Plugin>({
                _tag: "Broken",
                plugin: code.plugin,
                problem,
                loading: false,
              }),
            ),
          );

        // Ends as soon as it is interrupted, while what a plugin's code holds on to ends behind it.
        const loadApart = (code: PluginCode) =>
          Effect.uninterruptibleMask((restore) =>
            Effect.flatMap(Effect.forkIn(load(code), outer), (fiber) =>
              restore(Fiber.join(fiber)).pipe(
                Effect.onInterrupt(() => Effect.sync(() => fiber.interruptUnsafe())),
              ),
            ),
          );

        // Keeps each listed plugin loaded from the same code and tries the rest again, all at once. A
        // plugin that leaves is published as gone first, and its layer closes once its roots let go.
        const shown = (given: ReadonlyArray<Listed>) =>
          Effect.gen(function* () {
            const listed = Arr.dedupeWith(
              given,
              (a, b) => isCode(a) && isCode(b) && keyOf(a) === keyOf(b),
            );
            const codes = listed.filter(isCode);
            const wanted = new Set(codes.map(keyOf));
            const kept = ((yield* SubscriptionRef.get(state)) ?? []).filter(
              (plugin): plugin is Loaded => plugin._tag === "Loaded" && wanted.has(keyOf(plugin)),
            );
            const loaded = new Map<string, Plugin>(kept.map((plugin) => [keyOf(plugin), plugin]));
            const leaving = [...leases].filter(([key]) => !loaded.has(key));
            yield* Effect.uninterruptible(
              Effect.forEach(leaving, ([key, lease]) => {
                leases.delete(key);
                return Effect.andThen(
                  lease.leave,
                  Effect.map(Effect.forkIn(lease.close, outer), (closed) =>
                    closing.set(lease.plugin, closed),
                  ),
                );
              }),
            );
            const publish = (late: string, loading: false | "brief" | "slow") =>
              SubscriptionRef.set(
                state,
                listed.map((each) =>
                  each._tag === "Broken"
                    ? { ...each, loading: false }
                    : (loaded.get(keyOf(each)) ?? {
                        _tag: "Broken",
                        plugin: each.plugin,
                        problem: `the ui module of ${each.plugin} ${late}`,
                        loading,
                      }),
                ),
              );
            if (leaving.length > 0) yield* publish("is loading", "brief");
            yield* Effect.scoped(
              Effect.gen(function* () {
                const loading = yield* Effect.forEach(
                  codes.filter((code) => !loaded.has(keyOf(code))),
                  (code) =>
                    Effect.map(loadApart(code), (plugin) => loaded.set(keyOf(code), plugin)),
                  { concurrency: "unbounded", discard: true },
                ).pipe(Effect.forkScoped);
                const all = Fiber.await(loading);
                if (Option.isSome(yield* Effect.timeoutOption(all, together))) return;
                yield* publish("is still loading", "slow");
                yield* Effect.timeoutOption(all, Duration.subtract(limit, together));
              }),
            );
            yield* publish(`did not finish loading within ${Duration.format(limit)}`, false);
          });

        // Loads go on beside the window's connection, until the next list takes their place.
        const showing = yield* FiberHandle.make();
        const show = (given: ReadonlyArray<Listed>) => FiberHandle.run(showing, shown(given));

        const fromLast = Effect.flatMap(source.last, show);

        const fromPico = source.now.pipe(
          Effect.flatMap(show),
          Effect.catch((failed) =>
            failed._tag === "Failed" && failed.mayHaveRun !== true
              ? Effect.logWarning(`pico did not list its plugins: ${failed.message}`)
              : // pico went before it answered, as one whose start failed does.
                Effect.flatMap(SubscriptionRef.get(state), (list) =>
                  list === undefined ? fromLast : Effect.void,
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
