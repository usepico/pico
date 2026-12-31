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
import * as Query from "effect/ui/Query";
import * as QueryPersistence from "effect/ui/QueryPersistence";
import { Daemon, Drafts, Entries, FolderDialog, Layout, Tabs, UiPlugin } from "@usepico/ui/client";
import type { OwnMark, OwnTitle } from "../titles.ts";
import { Connection } from "./connection.ts";
import { leaseOn } from "./lease.ts";
import { stylesheetOf, uiPluginOf } from "./contributions/module.ts";
import { readyCommands } from "./contributions/commands.ts";
import { readyPresets } from "./contributions/presets.ts";
import { handlersOf } from "./contributions/handlers.ts";
import { loadedFromShell } from "./contributions/loaded.ts";
import { OpenRequests } from "./contributions/open-requests.ts";
import { loadFailuresOf, type Plugin } from "./contributions/plugin.ts";
import {
  type Failure,
  isCode,
  keyOf,
  type Listed,
  type PluginCode,
  PluginSource,
} from "./plugin-source.ts";

export type { OfferedFeature, Plugin } from "./contributions/plugin.ts";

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

// How long a plugin's Stream of handlers has, once the window is connected, to give its first list.
const handlersWait = Duration.seconds(2);

// How long a plugin has to load before the window goes on without it.
const limit = Duration.seconds(10);

// The plugins whose front-end code the window runs: those the shell's source lists, each imported, and
// its layer built once for every root that shows its Features. Their persisted answers stay in the device
// store under keyPrefix, so a window that starts while pico/server is down shows what it showed before
// under the same prefix. The stream starts at the first list the window has. settled ends when that list's
// plugins have loaded and each that gives its handlers as a Stream has given its first list, or, for one that
// has not, once the window has been connected to pico for a while.
export class Plugins extends Context.Service<
  Plugins,
  {
    readonly plugins: Stream.Stream<ReadonlyArray<Plugin>>;
    readonly settled: Effect.Effect<void>;
  }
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
          yield* loadedFromShell(published),
        ).pipe(
          Context.add(FolderDialog, yield* FolderDialog),
          Context.add(UiPlugin.LoadFailures, published.pipe(Stream.map(loadFailuresOf))),
        );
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
        const handlersGiven = new Map<string, Effect.Effect<void>>();

        const build = ({
          code,
          exports,
          ui,
          scope,
        }: {
          readonly code: PluginCode;
          readonly exports: unknown;
          readonly ui: UiPlugin.AnyDefined;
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
                Effect.fail<Failure>({
                  problem: `the ui layer of ${plugin} failed to build: ${Cause.pretty(cause)}`,
                  reason: String(Cause.squash(cause)),
                }),
              ),
            );
            const { hooks, given } = yield* handlersOf(plugin, ui.hooks, own, scope);
            handlersGiven.set(keyOf(code), given);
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
              hooks,
              commands: readyCommands(plugin, ui, lease.hold, own, yield* OpenRequests),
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
            if (!UiPlugin.isDefined(ui)) return yield* Effect.fail(ui);
            const scope = yield* Scope.fork(outer, "sequential");
            return yield* build({ code, exports, ui, scope });
          }).pipe(
            Effect.catch(({ problem, reason }) =>
              Effect.succeed<Plugin>({
                _tag: "Broken",
                plugin: code.plugin,
                problem,
                reason,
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
            const publish = (late: string, loading: false | "brief" | "slow", reason?: string) =>
              SubscriptionRef.set(
                state,
                listed.map((each) =>
                  each._tag === "Broken"
                    ? { ...each, loading: false }
                    : (loaded.get(keyOf(each)) ?? {
                        _tag: "Broken",
                        plugin: each.plugin,
                        problem: `the ui module of ${each.plugin} ${late}`,
                        ...(reason === undefined ? {} : { reason }),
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
            const within = `did not finish loading within ${Duration.format(limit)}`;
            yield* publish(within, false, `it ${within}`);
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
        const stillWaiting = connection.links.pipe(
          Stream.filter((link) => link._tag === "Connected"),
          Stream.runHead,
          Effect.andThen(Effect.sleep(handlersWait)),
        );
        const settled = published.pipe(
          Stream.runHead,
          Effect.flatMap((first) =>
            Effect.forEach(
              Option.getOrElse(first, () => []),
              (plugin) =>
                (plugin._tag === "Loaded" ? handlersGiven.get(keyOf(plugin)) : undefined) ??
                Effect.void,
              { discard: true },
            ).pipe(Effect.raceFirst(stillWaiting)),
          ),
        );
        return Plugins.of({
          plugins: published,
          settled,
        });
      }),
    );
}
