import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import { UiApi } from "@usepico/ui/api";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";

// A plugin a shell lists: its front-end code, or what is wrong with it. id names the code, and stays while
// the code does; load imports it as a module and answers its exports, and may be asked again.
export type Listed =
  | {
      readonly _tag: "Code";
      readonly plugin: string;
      readonly id: string;
      readonly load: Effect.Effect<unknown, string>;
    }
  | { readonly _tag: "Broken"; readonly plugin: string; readonly problem: string };

export type PluginCode = Extract<Listed, { readonly _tag: "Code" }>;

// Where a shell's front end gets the plugins' front-end code from.
export class PluginSource extends Context.Service<
  PluginSource,
  {
    // The plugins of the pico the window is connected to. Asked at each connection, and before any of
    // them runs.
    readonly now: Effect.Effect<ReadonlyArray<Listed>, DaemonFailed>;
    // The ones of the last pico the device knows, for a window without one.
    readonly last: Effect.Effect<ReadonlyArray<Listed>>;
  }
>()("pico/ui-page/PluginSource") {}

export const notLoaded = (plugin: string) => (problem: string) =>
  `the ui module of ${plugin} failed to load: ${problem}`;

type Bundle = (typeof UiApi.actions.list.output.Type)[number];

// Imports a bundle's text as an ES module and answers its exports.
export type ImportBundle = (text: string) => Effect.Effect<unknown, string>;

const ListJson = Schema.fromJsonString(UiApi.actions.list.output);
const listKey = "bundles";
const textKey = (sha256: string) => `bundle/${sha256}`;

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

// The plugins pico/ui/list answers, each a bundle of its own, imported once its text matches its sha256.
// The last list and each bundle's text stay in the device store under keyPrefix.
// TODO: delete this once the phone app shows a page the host built, as it is the only one that uses it.
export const bundlesThrough = (importBundle: ImportBundle, keyPrefix: string) =>
  Layer.effect(
    PluginSource,
    Effect.gen(function* () {
      const store = KeyValueStore.prefix(yield* KeyValueStore.KeyValueStore, keyPrefix);
      const daemon = yield* Daemon;
      const scope = yield* Effect.scope;

      const kept = (bundle: Bundle) =>
        store.get(textKey(bundle.sha256)).pipe(
          Effect.mapError((error) => error.message),
          Effect.flatMap((text) =>
            text === undefined
              ? Effect.fail(`the bundle of ${bundle.plugin} is not on this device`)
              : checked(bundle)(text),
          ),
        );

      // A stored text that fails its checksum is replaced by the daemon's, checked in turn.
      const fetched = (bundle: Bundle) =>
        kept(bundle).pipe(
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

      // Each import of a text runs its top level, which cannot be undone.
      const imported = new Map<string, Deferred.Deferred<unknown, string>>();
      const importOnce = ({ sha256 }: Bundle, text: string) =>
        Effect.suspend(() => {
          const known = imported.get(sha256);
          if (known !== undefined) return Deferred.await(known);
          const exports = Deferred.makeUnsafe<unknown, string>();
          imported.set(sha256, exports);
          return Effect.andThen(
            Effect.forkIn(Deferred.into(importBundle(text), exports), scope),
            Deferred.await(exports),
          );
        });
      // Reads each text before the window starts to wait for the plugins, as one may come over a slow network.
      const codes = (
        listed: ReadonlyArray<Bundle>,
        textOf: (bundle: Bundle) => Effect.Effect<string, string>,
      ) =>
        Effect.forEach(listed, (bundle) =>
          Effect.map(
            Effect.exit(imported.has(bundle.sha256) ? Effect.succeed("") : textOf(bundle)),
            (text): PluginCode => ({
              _tag: "Code",
              plugin: bundle.plugin,
              id: bundle.sha256,
              load: Effect.flatMap(text, (code) =>
                Effect.mapError(importOnce(bundle, code), notLoaded(bundle.plugin)),
              ),
            }),
          ),
        );

      return PluginSource.of({
        now: Effect.gen(function* () {
          const listed = yield* daemon.call(UiApi.actions.list, {});
          yield* Effect.ignore(
            Effect.flatMap(Schema.encodeEffect(ListJson)(listed), (json) =>
              store.set(listKey, json),
            ),
          );
          yield* Effect.ignore(
            Effect.gen(function* () {
              const wanted = new Set(listed.map(({ sha256 }) => textKey(sha256)));
              for (const key of yield* store.keys)
                if (key.startsWith(textKey("")) && !wanted.has(key)) yield* store.remove(key);
            }),
          );
          return yield* codes(listed, fetched);
        }),
        last: store.get(listKey).pipe(
          Effect.flatMap((json) =>
            json === undefined ? Effect.succeed([]) : Schema.decodeEffect(ListJson)(json),
          ),
          Effect.orElseSucceed(() => []),
          Effect.flatMap((listed) => codes(listed, kept)),
        ),
      });
    }),
  );
