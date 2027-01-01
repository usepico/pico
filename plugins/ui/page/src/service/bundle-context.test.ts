import { describe, expect, it } from "@effect/vitest";
import * as SqliteClient from "@effect/sql-sqlite-wasm/SqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as Query from "effect/ui/Query";
import {
  Daemon,
  Drafts,
  Entries,
  FolderDialog,
  Layout,
  OpenFile,
  UiPlugin,
} from "@usepico/ui/client";
import { Leaving } from "@usepico/ui-page/front-end";
import { deviceDbAt, picoHome, startServer } from "@usepico/ui-page/testing";
import {
  Review,
  bundles,
  deviceStore,
  listing,
  loaded,
  pluginsWith,
  reviewOf,
  sha256Of,
  textA,
  uiModule,
} from "../../test/plugins.ts";

describe("what the window gives a plugin's module", () => {
  it.effect(
    "opened 30 days later while pico/server is down, still has a plugin's persisted query answers, and none of another home's",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        let online = true;
        class Kept extends Query.Service<Kept>()("acme/todo/kept", {
          success: Schema.String,
          error: Schema.String,
          persist: true,
          staleTime: "1 hour",
        }) {}
        const { importBundle } = bundles([], {
          [textA]: uiModule(
            "acme/todo",
            Layer.effect(
              Review,
              Effect.map(Effect.context<Kept | Query.Cache>(), (context) =>
                Kept.get({}).pipe(
                  Effect.catch(() => Effect.map(Kept.peek({}), AsyncResult.value)),
                  Effect.provideContext(context),
                ),
              ),
            ).pipe(
              Layer.provide(
                Kept.toLayer(() => (online ? Effect.succeed("mine") : Effect.fail("offline"))),
              ),
            ),
          ),
        });
        const store = yield* deviceStore;
        const source = listing(importBundle);
        source.set([{ plugin: "acme/todo", text: textA }]);
        yield* Effect.gen(function* () {
          yield* startServer(home, serverDir, []);
          const { until } = yield* pluginsWith(serverDir, store, source.layer);
          const [plugin] = yield* until(loaded("acme/todo", sha256Of(textA)));
          expect(yield* reviewOf(plugin)).toBe("mine");
        }).pipe(Effect.scoped);

        online = false;
        yield* TestClock.adjust("30 days");
        const { until } = yield* pluginsWith(serverDir, store, source.layer);
        const [plugin] = yield* until(loaded("acme/todo", sha256Of(textA)));
        expect(yield* reviewOf(plugin)).toStrictEqual(Option.some("mine"));

        const other = yield* picoHome;
        yield* startServer(other.home, other.serverDir, []);
        const theirSource = listing(importBundle);
        theirSource.set([{ plugin: "acme/todo", text: textA }]);
        const elsewhere = yield* pluginsWith(other.serverDir, store, theirSource.layer);
        const [theirs] = yield* elsewhere.until(loaded("acme/todo", sha256Of(textA)));
        expect(yield* reviewOf(theirs)).toStrictEqual(Option.none());
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "gives a module's layer and its queries the window's services for plugins, and nothing through which they reach the device database",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        yield* startServer(home, serverDir, []);
        const database = yield* Layer.build(deviceDbAt());
        const held = Context.add(
          database,
          SqliteClient.SqliteClient,
          Context.get(database, SqlClient.SqlClient) as never,
        );
        const named = (context: Context.Context<never>) =>
          Object.entries({
            Daemon,
            Drafts,
            Entries,
            Layout,
            Loaded: UiPlugin.Loaded,
            SqlClient: SqlClient.SqlClient,
            SqliteClient: SqliteClient.SqliteClient,
            KeyValueStore: KeyValueStore.KeyValueStore,
            Leaving,
          }).flatMap(([name, { key }]) => (context.mapUnsafe.has(key) ? [name] : []));
        expect(named(held)).toStrictEqual([
          "SqlClient",
          "SqliteClient",
          "KeyValueStore",
          "Leaving",
        ]);
        const given: Array<ReadonlyArray<string>> = [];
        class Asked extends Query.Service<Asked>()("acme/todo/asked", {
          success: Schema.Array(Schema.String),
          staleTime: "1 hour",
        }) {}
        const { importBundle } = bundles([], {
          [textA]: uiModule(
            "acme/todo",
            Layer.effect(
              Review,
              Effect.map(Effect.context<Asked | Query.Cache>(), (context) => {
                given.push(named(context));
                return Asked.get({}).pipe(Effect.provideContext(context));
              }),
            ).pipe(Layer.provide(Asked.toLayer(() => Effect.map(Effect.context(), named)))),
          ),
        });
        const source = listing(importBundle);
        source.set([{ plugin: "acme/todo", text: textA }]);
        const { until } = yield* pluginsWith(serverDir, held, source.layer);
        const [plugin] = yield* until(loaded("acme/todo", sha256Of(textA)));
        const services = ["Daemon", "Drafts", "Entries", "Layout", "Loaded"];
        expect(given).toStrictEqual([services]);
        expect(yield* reviewOf(plugin)).toStrictEqual(services);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "gives a module's layer the folder dialog of the shell, and null in a shell without one",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        yield* startServer(home, serverDir, []);
        const { importBundle } = bundles([], {
          [textA]: uiModule(
            "acme/todo",
            Layer.effect(Review, Effect.map(FolderDialog, Effect.succeed)),
          ),
        });
        const seenWith = (dialog: Layer.Layer<never>) =>
          Effect.gen(function* () {
            const source = listing(importBundle);
            source.set([{ plugin: "acme/todo", text: textA }]);
            const { until } = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
            const [plugin] = yield* until(loaded("acme/todo", sha256Of(textA)));
            return yield* reviewOf(plugin);
          }).pipe(Effect.scoped, Effect.provide(dialog));
        const dialog = { choose: Effect.succeed("/a") };
        expect(yield* seenWith(Layer.succeed(FolderDialog, dialog))).toBe(dialog);
        expect(yield* seenWith(Layer.empty)).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives a module's layer the shell's way to open a file, and null in a shell without one",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        yield* startServer(home, serverDir, []);
        const { importBundle } = bundles([], {
          [textA]: uiModule(
            "acme/todo",
            Layer.effect(Review, Effect.map(OpenFile, Effect.succeed)),
          ),
        });
        const seenWith = (service: Layer.Layer<never>) =>
          Effect.gen(function* () {
            const source = listing(importBundle);
            source.set([{ plugin: "acme/todo", text: textA }]);
            const { until } = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
            const [plugin] = yield* until(loaded("acme/todo", sha256Of(textA)));
            return yield* reviewOf(plugin);
          }).pipe(Effect.scoped, Effect.provide(service));
        const opener = { open: () => Effect.succeed("opened" as const) };
        expect(yield* seenWith(Layer.succeed(OpenFile, opener))).toBe(opener);
        expect(yield* seenWith(Layer.empty)).toBeNull();
      }).pipe(Effect.scoped),
  );
});
