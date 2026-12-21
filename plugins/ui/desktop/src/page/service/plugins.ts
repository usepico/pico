import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Feature from "effect/ui/Feature";
import type * as Query from "effect/ui/Query";
import { UiApi } from "@usepico/ui/api";
import { Daemon, type UiModule } from "@usepico/ui/client";
import { Connection } from "./connection.ts";

export type Bundle = (typeof UiApi.actions.list.output.Type)[number];

export type Plugin =
  | (Bundle & {
      readonly _tag: "Loaded";
      readonly context: Context.Context<never>;
      readonly tabs: ReadonlyArray<Feature.Any>;
    })
  | (Bundle & { readonly _tag: "Broken"; readonly problem: string });

// Imports a bundle's text as an ES module and answers its exports.
export type ImportBundle = (text: string) => Effect.Effect<unknown, string>;

const Listed = Schema.fromJsonString(UiApi.actions.list.output);
const listKey = "bundles";
const textKey = (sha256: string) => `bundle/${sha256}`;
const keyOf = (bundle: Bundle) => `${bundle.plugin} ${bundle.sha256}`;

const sha256Of = (text: string) =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).pipe(
    Effect.map((digest) =>
      Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""),
    ),
  );

const uiModuleOf = (plugin: string, exports: unknown): UiModule | string => {
  const exported = (name: string) =>
    Predicate.hasProperty(exports, name) ? { value: exports[name] } : undefined;
  const layer = exported("layer");
  const tabs = exported("tabs");
  const problems = [
    layer === undefined
      ? "does not provide an export named 'layer'"
      : Layer.isLayer(layer.value)
        ? undefined
        : "exports a 'layer' that is not a Layer",
    tabs === undefined
      ? "does not provide an export named 'tabs'"
      : Array.isArray(tabs.value) && tabs.value.every(Feature.isService)
        ? undefined
        : "exports 'tabs' that are not all Features",
  ].filter((problem) => problem !== undefined);
  if (problems.length > 0) return `the ui module of ${plugin} ${problems.join(" and ")}`;
  // A Layer does not say at run time which services it needs; building it with too few fails.
  return exports as UiModule;
};

// The plugins whose front-end code the window runs: the bundles pico/ui/list answers, each checked
// against its sha256, imported, and its layer built once for every root that shows its Features.
// The last list and each bundle's text stay in the device store, so a window that starts while
// pico/server is down shows the plugins it showed before.
export class Plugins extends Context.Service<
  Plugins,
  { readonly plugins: Stream.Stream<ReadonlyArray<Plugin>> }
>()("pico/ui-desktop/Plugins") {
  static readonly layer = (importBundle: ImportBundle) =>
    Layer.effect(
      Plugins,
      Effect.gen(function* () {
        const base = yield* Effect.context<Daemon | Query.Cache>();
        const daemon = yield* Daemon;
        const connection = yield* Connection;
        const store = yield* KeyValueStore.KeyValueStore;
        const outer = yield* Effect.scope;
        const state = yield* SubscriptionRef.make<ReadonlyArray<Plugin>>([]);
        const scopes = new Map<string, Scope.Closeable>();

        const load = (bundle: Bundle, text: Effect.Effect<string, string>) =>
          Effect.gen(function* () {
            const checked = yield* text;
            const actual = yield* sha256Of(checked);
            if (actual !== bundle.sha256)
              return yield* Effect.fail(
                `the bundle of ${bundle.plugin} failed its checksum: wanted sha256 ${bundle.sha256} but got ${actual}`,
              );
            const ui = uiModuleOf(bundle.plugin, yield* importBundle(checked));
            if (typeof ui === "string") return yield* Effect.fail(ui);
            const scope = yield* Scope.fork(outer, "sequential");
            const context = yield* Layer.buildWithScope(ui.layer, scope).pipe(
              Effect.provideContext(base),
              Effect.catchCause((cause) =>
                Effect.andThen(
                  Scope.close(scope, Exit.failCause(cause)),
                  Effect.fail(
                    `the ui layer of ${bundle.plugin} failed to build: ${Cause.pretty(cause)}`,
                  ),
                ),
              ),
            );
            scopes.set(keyOf(bundle), scope);
            return { ...bundle, _tag: "Loaded", context, tabs: ui.tabs } satisfies Plugin;
          }).pipe(
            Effect.catch((problem) =>
              Effect.succeed<Plugin>({ ...bundle, _tag: "Broken", problem }),
            ),
          );

        // Keeps each listed plugin already loaded from the same sha256, closes the layers of the rest
        // first, then loads the new ones, in list order.
        const show = (
          listed: ReadonlyArray<Bundle>,
          textOf: (bundle: Bundle) => Effect.Effect<string, string>,
        ) =>
          Effect.gen(function* () {
            const same = (a: Bundle) => (b: Bundle) =>
              a.plugin === b.plugin && a.sha256 === b.sha256;
            const kept = (yield* SubscriptionRef.get(state)).filter((plugin) =>
              listed.some(same(plugin)),
            );
            for (const [key, scope] of scopes)
              if (!kept.some((loaded) => keyOf(loaded) === key)) {
                scopes.delete(key);
                yield* Scope.close(scope, Exit.void);
              }
            yield* SubscriptionRef.set(state, kept);
            const next = yield* Effect.forEach(listed, (bundle) => {
              const loaded = kept.find(same(bundle));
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
                : Effect.succeed(text),
            ),
          );

        const fetchedText = (bundle: Bundle) =>
          cachedText(bundle).pipe(
            Effect.catch(() =>
              daemon.call(UiApi.actions.source, { sha256: bundle.sha256 }).pipe(
                Effect.mapError((failed) =>
                  failed._tag === "Failed" ? failed.message : failed.reason,
                ),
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

        yield* fromDevice.pipe(
          Effect.andThen(
            connection.links.pipe(
              Stream.filter((link) => link._tag === "Connected"),
              Stream.runForEach(() => fromDaemon),
            ),
          ),
          Effect.forkScoped,
        );
        return Plugins.of({ plugins: SubscriptionRef.changes(state) });
      }),
    );
}
