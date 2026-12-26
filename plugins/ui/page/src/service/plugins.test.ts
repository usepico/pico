import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Feature from "effect/ui/Feature";
import * as Query from "effect/ui/Query";
import * as Html from "effect/ui/html/Html";
import { naming } from "@acme/naming";
import { UiApi } from "@usepico/ui/api";
import type { Plugin } from "@usepico/ui-page/front-end";
import { planRoot } from "@usepico/ui-page/roots";
import { picoHome, startServer, writeFile } from "@usepico/ui-page/testing";
import {
  Review,
  bundles,
  deviceStore,
  loaded,
  loadedFrom,
  notesText,
  pluginsWith,
  problems,
  reviewOf,
  settled,
  sha256Of,
  textA,
  textB,
  uiModule,
  withUi,
} from "../../test/plugins.ts";

// Two ui modules whose layers define a query named acme/todo/review, one answering a string and one a
// number, each read back as a Review.
class OldReview extends Query.Service<OldReview>()("acme/todo/review", {
  success: Schema.String,
  staleTime: "1 hour",
}) {}

class NewReview extends Query.Service<NewReview>()("acme/todo/review", {
  success: Schema.Finite,
  staleTime: "1 hour",
}) {}

const reviewOld = uiModule(
  "acme/todo",
  Layer.effect(
    Review,
    Effect.map(Effect.context<OldReview | Query.Cache>(), (context) =>
      OldReview.get({}).pipe(Effect.provideContext(context)),
    ),
  ).pipe(Layer.provide(OldReview.toLayer(Effect.succeed(() => Effect.succeed("old version"))))),
);

const reviewNew = uiModule(
  "acme/todo",
  Layer.effect(
    Review,
    Effect.map(Effect.context<NewReview | Query.Cache>(), (context) =>
      NewReview.get({}).pipe(Effect.provideContext(context)),
    ),
  ).pipe(Layer.provide(NewReview.toLayer(Effect.succeed(() => Effect.succeed(42))))),
);

describe("the plugins the window runs", () => {
  it.effect(
    "publishes no list before the first one pico/server or the device store gives, so a tab never shows its plugin as missing while the window starts",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const file = `${home}/todo.js`;
        yield* writeFile(file, textA);
        yield* startServer(home, serverDir, [withUi, naming("todo", file)]);
        const { first } = yield* pluginsWith(
          serverDir,
          yield* deviceStore,
          bundles([textA]).importBundle,
        );
        expect(problems(yield* first)).toStrictEqual(["Loaded"]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "imports each listed bundle once and builds its layer once, and keeps it across a reconnect while its sha256 is unchanged",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const file = `${home}/todo.js`;
        yield* writeFile(file, textA);
        yield* writeFile(`${home}/notes.js`, notesText);
        const served = bundles([textA]);
        const first = yield* startServer(home, serverDir, [withUi, naming("todo", file)]);
        const { until, reconnect } = yield* pluginsWith(
          serverDir,
          yield* deviceStore,
          served.importBundle,
        );
        yield* until(loaded("acme/todo", sha256Of(textA)));
        expect(served.events).toStrictEqual(["build A"]);

        yield* first.stop;
        yield* reconnect(
          startServer(home, serverDir, [
            withUi,
            naming("todo", file),
            naming("notes", `${home}/notes.js`),
          ]),
        );
        yield* until((list) => list.length === 2 && list.every((p) => p._tag === "Loaded"));
        expect(served.events).toStrictEqual(["build A"]);
        expect(served.imported).toStrictEqual([textA, notesText]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "closes the layer of a plugin no longer listed, and loads a changed bundle in place of the old one",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const file = `${home}/todo.js`;
        yield* writeFile(file, textA);
        const served = bundles([textA, textB]);
        const first = yield* startServer(home, serverDir, [withUi, naming("todo", file)]);
        const { until, reconnect } = yield* pluginsWith(
          serverDir,
          yield* deviceStore,
          served.importBundle,
        );
        yield* until(loaded("acme/todo", sha256Of(textA)));

        yield* first.stop;
        const second = yield* startServer(home, serverDir, [withUi]);
        yield* reconnect(Effect.void);
        yield* until((plugins) => plugins.length === 0);
        yield* settled(() => served.events.length === 2);
        expect(served.events).toStrictEqual(["build A", "close A"]);

        yield* second.stop;
        yield* writeFile(file, textB);
        yield* reconnect(startServer(home, serverDir, [withUi, naming("todo", file)]));
        yield* until(loaded("acme/todo", sha256Of(textB)));
        expect(served.events).toStrictEqual(["build A", "close A", "build B"]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "keeps the layer of a plugin that left the list open while a root holds it, lets no new root hold it, and builds its replacement only after it closed",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const file = `${home}/todo.js`;
        yield* writeFile(file, textA);
        const served = bundles([textA, textB]);
        const first = yield* startServer(home, serverDir, [withUi, naming("todo", file)]);
        const { until, reconnect } = yield* pluginsWith(
          serverDir,
          yield* deviceStore,
          served.importBundle,
        );
        const old = loadedFrom(
          "acme/todo",
          sha256Of(textA),
        )(yield* until(loaded("acme/todo", sha256Of(textA))));
        if (old?._tag !== "Loaded") return yield* Effect.die("acme/todo did not load");
        const root = yield* Scope.make();
        expect(yield* Scope.provide(old.hold, root)).toBe(true);

        yield* first.stop;
        yield* writeFile(file, textB);
        yield* reconnect(startServer(home, serverDir, [withUi, naming("todo", file)]));
        yield* until((plugins) => plugins.length === 0);
        expect(yield* Effect.scoped(old.hold)).toBe(false);
        yield* settled(() => served.events.length > 1);
        expect(served.events).toStrictEqual(["build A"]);

        yield* Scope.close(root, Exit.void);
        yield* until(loaded("acme/todo", sha256Of(textB)));
        expect(served.events).toStrictEqual(["build A", "close A", "build B"]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "gives a changed bundle a query cache of its own, so its queries answer with its definitions rather than the old bundle's",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const file = `${home}/todo.js`;
        yield* writeFile(file, textA);
        const served = bundles([], { [textA]: reviewOld, [textB]: reviewNew });
        const first = yield* startServer(home, serverDir, [withUi, naming("todo", file)]);
        const { until, reconnect } = yield* pluginsWith(
          serverDir,
          yield* deviceStore,
          served.importBundle,
        );
        const before = yield* until(loaded("acme/todo", sha256Of(textA)));
        expect(yield* reviewOf(before[0])).toBe("old version");

        yield* first.stop;
        yield* writeFile(file, textB);
        yield* reconnect(startServer(home, serverDir, [withUi, naming("todo", file)]));
        const after = yield* until(loaded("acme/todo", sha256Of(textB)));
        expect(yield* reviewOf(after[0])).toBe(42);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "opened while pico/server is down, runs the plugins it ran last from the device store, never imports a stored bundle whose text does not match its sha256, and loads pico/server's copy once it is back",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        yield* writeFile(`${home}/todo.js`, textA);
        yield* writeFile(`${home}/notes.js`, notesText);
        const store = yield* deviceStore;
        const served = bundles([textA]);
        const servedPlugins = [
          withUi,
          naming("todo", `${home}/todo.js`),
          naming("notes", `${home}/notes.js`),
        ];
        yield* Effect.gen(function* () {
          yield* startServer(home, serverDir, servedPlugins);
          const { until } = yield* pluginsWith(serverDir, store, served.importBundle);
          yield* until((plugins) => plugins.length === 2);
        }).pipe(Effect.scoped);
        const notes = sha256Of(notesText);
        const kvs = Context.get(store, KeyValueStore.KeyValueStore);
        yield* kvs.set(`${serverDir}/bundle/${notes}`, "// tampered\n");
        served.imported.length = 0;

        const { until, reconnect } = yield* pluginsWith(serverDir, store, served.importBundle);
        expect(problems(yield* until((list) => list.length === 2))).toStrictEqual([
          `the bundle of acme/notes failed its checksum: wanted sha256 ${notes} but got ${sha256Of("// tampered\n")}`,
          "Loaded",
        ]);
        expect(served.imported).toStrictEqual([textA]);

        yield* reconnect(startServer(home, serverDir, servedPlugins));
        yield* until(loaded("acme/notes", notes));
        expect(served.imported).toStrictEqual([textA, notesText]);
        expect(yield* kvs.get(`${serverDir}/bundle/${notes}`)).toBe(notesText);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "never imports a bundle whose text from pico/ui/source does not hash to the sha256 pico/ui/list gave, and names the plugin and both hashes",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        yield* writeFile(`${home}/notes.js`, notesText);
        const served = bundles([]);
        yield* startServer(home, serverDir, [withUi, naming("notes", `${home}/notes.js`)]);
        const { until } = yield* pluginsWith(
          serverDir,
          yield* deviceStore,
          served.importBundle,
          (real) => ({
            ...real,
            call: (action, input) =>
              action.name === UiApi.actions.source.name
                ? (Effect.succeed("// tampered\n") as never)
                : real.call(action, input),
          }),
        );
        expect(problems(yield* until((list) => list.length === 1))).toStrictEqual([
          `the bundle of acme/notes failed its checksum: wanted sha256 ${sha256Of(notesText)} but got ${sha256Of("// tampered\n")}`,
        ]);
        expect(served.imported).toStrictEqual([]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "imports each bundle once per window: across three reconnects it imports again neither a bundle whose import failed, nor a ui module that is not valid, nor one whose layer failed to build, and builds that layer again until it builds",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        yield* writeFile(`${home}/todo.js`, textA);
        yield* writeFile(`${home}/notes.js`, notesText);
        const badText = "// acme/bad, throws when imported\n";
        yield* writeFile(`${home}/bad.js`, badText);
        let attempts = 0;
        const served = bundles([], {
          [notesText]: { tabs: [] },
          [textA]: uiModule(
            "acme/todo",
            Layer.effectDiscard(
              Effect.suspend(() => {
                attempts += 1;
                return attempts < 4 ? Effect.fail(`attempt ${attempts}`) : Effect.void;
              }),
            ).pipe(Layer.orDie),
          ),
        });
        const servedPlugins = [
          withUi,
          naming("todo", `${home}/todo.js`),
          naming("notes", `${home}/notes.js`),
          naming("bad", `${home}/bad.js`),
        ];
        let server = yield* startServer(home, serverDir, servedPlugins);
        const restart = Effect.map(startServer(home, serverDir, servedPlugins), (next) => {
          server = next;
        });
        const { until, reconnect } = yield* pluginsWith(
          serverDir,
          yield* deviceStore,
          served.importBundle,
        );
        const failed = (attempt: number) => (plugins: ReadonlyArray<Plugin>) =>
          plugins.some(
            (plugin) =>
              plugin.plugin === "acme/todo" &&
              plugin._tag === "Broken" &&
              plugin.problem.includes(`attempt ${attempt}`),
          );
        yield* until(failed(1));
        for (const attempt of [2, 3]) {
          yield* server.stop;
          yield* reconnect(restart);
          yield* until(failed(attempt));
        }
        yield* server.stop;
        yield* reconnect(restart);
        const plugins = yield* until(loaded("acme/todo", sha256Of(textA)));
        expect(problems(plugins).toSorted()).toStrictEqual([
          "Loaded",
          `the ui module of acme/bad failed to load: no module ${badText}`,
          "the ui module of acme/notes does not provide a default export made by UiPlugin.define",
        ]);
        expect(served.imported.toSorted()).toStrictEqual([badText, notesText, textA].toSorted());
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "imports a bundle that two plugins share once, and names each of them when the import failed",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const badText = "// throws when imported\n";
        yield* writeFile(`${home}/bad.js`, badText);
        yield* startServer(home, serverDir, [
          withUi,
          naming("notes", `${home}/bad.js`),
          naming("bad", `${home}/bad.js`),
        ]);
        const served = bundles([]);
        const { first } = yield* pluginsWith(serverDir, yield* deviceStore, served.importBundle);
        expect(problems(yield* first).toSorted()).toStrictEqual([
          `the ui module of acme/bad failed to load: no module ${badText}`,
          `the ui module of acme/notes failed to load: no module ${badText}`,
        ]);
        expect(served.imported).toStrictEqual([badText]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "opened while pico/server is up, runs only the plugins pico/server lists, never one the device store kept from before",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        yield* writeFile(`${home}/todo.js`, textA);
        yield* writeFile(`${home}/notes.js`, notesText);
        const store = yield* deviceStore;
        const served = bundles([textA]);
        yield* Effect.gen(function* () {
          yield* startServer(home, serverDir, [
            withUi,
            naming("todo", `${home}/todo.js`),
            naming("notes", `${home}/notes.js`),
          ]);
          const { until } = yield* pluginsWith(serverDir, store, served.importBundle);
          yield* until((plugins) => plugins.length === 2);
        }).pipe(Effect.scoped);
        served.imported.length = 0;

        yield* startServer(home, serverDir, [withUi, naming("todo", `${home}/todo.js`)]);
        const { until } = yield* pluginsWith(serverDir, store, served.importBundle);
        yield* until(loaded("acme/todo", sha256Of(textA)));
        expect(served.imported).toStrictEqual([textA]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "keeps each home's plugins apart in one device store: another home opened while its pico/server is down runs none of them, and its pico/server's list removes none of their bundles",
    () =>
      Effect.gen(function* () {
        const first = yield* picoHome;
        yield* writeFile(`${first.home}/notes.js`, notesText);
        const store = yield* deviceStore;
        const served = bundles([textA]);
        yield* Effect.gen(function* () {
          yield* startServer(first.home, first.serverDir, [
            withUi,
            naming("notes", `${first.home}/notes.js`),
          ]);
          const { until } = yield* pluginsWith(first.serverDir, store, served.importBundle);
          yield* until(loaded("acme/notes", sha256Of(notesText)));
        }).pipe(Effect.scoped);
        served.imported.length = 0;

        const second = yield* picoHome;
        yield* writeFile(`${second.home}/todo.js`, textA);
        const { until, reconnect } = yield* pluginsWith(
          second.serverDir,
          store,
          served.importBundle,
        );
        yield* reconnect(
          startServer(second.home, second.serverDir, [
            withUi,
            naming("todo", `${second.home}/todo.js`),
          ]),
        );
        yield* until(loaded("acme/todo", sha256Of(textA)));
        expect(served.imported).toStrictEqual([textA]);
        served.imported.length = 0;

        const { until: untilFirst } = yield* pluginsWith(
          first.serverDir,
          store,
          served.importBundle,
        );
        yield* untilFirst(loaded("acme/notes", sha256Of(notesText)));
        expect(served.imported).toStrictEqual([notesText]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "runs a plugin that pico/ui/list names twice from one layer, and closes that layer once the plugin leaves the list",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const file = `${home}/todo.js`;
        yield* writeFile(file, textA);
        const served = bundles([textA]);
        const first = yield* startServer(home, serverDir, [withUi, naming("todo", file)]);
        const { until, reconnect } = yield* pluginsWith(
          serverDir,
          yield* deviceStore,
          served.importBundle,
          (real) => ({
            ...real,
            call: (action, input) =>
              action.name === UiApi.actions.list.name
                ? (Effect.map(real.call(UiApi.actions.list, {}), (listed) => [
                    ...listed,
                    ...listed,
                  ]) as never)
                : real.call(action, input),
          }),
        );
        expect(problems(yield* until(loaded("acme/todo", sha256Of(textA))))).toStrictEqual([
          "Loaded",
        ]);
        expect(served.events).toStrictEqual(["build A"]);

        yield* first.stop;
        yield* reconnect(startServer(home, serverDir, [withUi]));
        yield* until((plugins) => plugins.length === 0);
        yield* settled(() => served.events.length > 1);
        expect(served.events).toStrictEqual(["build A", "close A"]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "names a plugin whose ui module has no default export made by UiPlugin.define, and one whose UiPlugin is another plugin's",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        yield* writeFile(`${home}/todo.js`, textA);
        yield* writeFile(`${home}/notes.js`, notesText);
        const served = bundles([], {
          [textA]: { default: { layer: Layer.empty, tabs: [] } },
          [notesText]: uiModule("acme/todo", Layer.empty),
        });
        yield* startServer(home, serverDir, [
          withUi,
          naming("todo", `${home}/todo.js`),
          naming("notes", `${home}/notes.js`),
        ]);
        const { until } = yield* pluginsWith(serverDir, yield* deviceStore, served.importBundle);
        expect(problems(yield* until((plugins) => plugins.length === 2))).toStrictEqual([
          "the ui module of acme/notes declares its plugin as acme/todo, but acme/notes registered it",
          "the ui module of acme/todo does not provide a default export made by UiPlugin.define",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lets a tab show a Feature that a plugin's layer provides though its UiPlugin.api lists none",
    () =>
      Effect.gen(function* () {
        class Hello extends Feature.Service<Hello>()("acme/notes/hello", {
          props: Schema.Struct({}),
        }) {}
        const hello = Hello.toLayer(
          Html.component({
            name: "Hello",
            props: Schema.Struct({}),
            model: Schema.Struct({}),
            message: Schema.Never,
          }).make({ init: () => ({}), update: ($) => $.model, view: (h) => h.p("hello") }),
        );
        const { home, serverDir } = yield* picoHome;
        yield* writeFile(`${home}/notes.js`, notesText);
        const served = bundles([], { [notesText]: uiModule("acme/notes", hello) });
        yield* startServer(home, serverDir, [withUi, naming("notes", `${home}/notes.js`)]);
        const { until } = yield* pluginsWith(serverDir, yield* deviceStore, served.importBundle);
        const plan = yield* planRoot(yield* until(loaded("acme/notes", sha256Of(notesText))), {
          feature: "acme/notes/hello",
          props: {},
        });
        expect(plan._tag === "Show" ? plan.feature : plan.text).toBe("acme/notes/hello");
      }).pipe(Effect.scoped),
    30_000,
  );
});
