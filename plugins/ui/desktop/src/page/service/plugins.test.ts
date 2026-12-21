import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Stream from "effect/Stream";
import { naming } from "@acme/naming";
import * as TodoUi from "@acme/todo/ui";
import { ui } from "@usepico/ui";
import type { UiModule } from "@usepico/ui/client";
import { planOf } from "@usepico/ui-desktop/roots";
import { Connection, FrontEnd, type Plugin, Plugins } from "@usepico/ui-desktop/front-end";
import { advancing, picoHome, serveRoutes, startServer, writeFile } from "../../../test/daemon.ts";

const sha256Of = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

const notesText = "// acme/notes\n";
const textA = "// acme/todo, bundle A\n";
const textB = "// acme/todo, bundle B\n";

// The bundles a test serves, by text: todo maps to the todo fixture's ui module, which counts each
// build of its layer and each close of it, and each import of a text is recorded.
const bundles = (
  todoTexts: ReadonlyArray<string>,
  others: Readonly<Record<string, unknown>> = {},
) => {
  const imported: Array<string> = [];
  const counts = { builds: 0, closed: 0 };
  const todo: UiModule = {
    tabs: TodoUi.tabs,
    layer: Layer.merge(
      TodoUi.layer,
      Layer.effectDiscard(
        Effect.acquireRelease(
          Effect.sync(() => {
            counts.builds += 1;
          }),
          () =>
            Effect.sync(() => {
              counts.closed += 1;
            }),
        ),
      ),
    ),
  };
  const modules: Readonly<Record<string, unknown>> = {
    ...Object.fromEntries(todoTexts.map((text) => [text, todo])),
    [notesText]: { layer: Layer.empty, tabs: [] },
    ...others,
  };
  return {
    imported,
    counts,
    importBundle: (text: string) =>
      Effect.suspend(() => {
        imported.push(text);
        return text in modules ? Effect.succeed(modules[text]) : Effect.fail(`no module ${text}`);
      }),
  };
};

const withUi = { name: "@usepico/ui", definition: ui };

// The window's Plugins over serverDir's pico/server, or none, with store as its device store.
const pluginsWith = (
  serverDir: string | undefined,
  store: Context.Context<KeyValueStore.KeyValueStore>,
  importBundle: (text: string) => Effect.Effect<unknown, string>,
) =>
  Effect.gen(function* () {
    const launch =
      serverDir === undefined
        ? ({ _tag: "NoHome", problem: "no home in this test" } as const)
        : ({ _tag: "Home", serverDir } as const);
    const context = yield* Layer.build(
      FrontEnd({
        launch,
        origin: yield* serveRoutes(launch),
        store: Layer.succeedContext(store),
        importBundle,
      }).pipe(Layer.provide(FetchHttpClient.layer)),
    );
    const { plugins } = Context.get(context, Plugins);
    const { links } = Context.get(context, Connection);
    const linked = (tag: "Connected" | "Disconnected") =>
      links.pipe(
        Stream.filter((link) => link._tag === tag),
        Stream.runHead,
      );
    return {
      // Waits for the first list of plugins that passes check.
      until: (check: (plugins: ReadonlyArray<Plugin>) => boolean) =>
        plugins.pipe(Stream.filter(check), Stream.runHead, Effect.map(Option.getOrThrow)),
      // After pico/server stops, starts it with start and waits for the window to connect again.
      reconnect: <A, E, R>(start: Effect.Effect<A, E, R>) =>
        Effect.gen(function* () {
          yield* linked("Disconnected");
          yield* start;
          yield* advancing(linked("Connected"));
        }),
    };
  });

const deviceStore = Layer.build(KeyValueStore.layerMemory);

const loaded = (plugin: string, sha256: string) => (plugins: ReadonlyArray<Plugin>) =>
  plugins.some((p) => p.plugin === plugin && p.sha256 === sha256 && p._tag === "Loaded");

describe("the plugins the window runs", () => {
  it.effect(
    "imports each listed bundle once and builds its layer once for every root that shows its Features, and keeps it across a reconnect while its sha256 is unchanged",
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
        const plugins = yield* until(loaded("acme/todo", sha256Of(textA)));
        const plans = yield* planOf(plugins, [{ feature: "acme/todo/list", props: {} }]);
        expect(plans).toMatchObject([
          { _tag: "Show", feature: "acme/todo/list" },
          { _tag: "Show", feature: "acme/todo/list" },
        ]);
        expect(served.counts).toStrictEqual({ builds: 1, closed: 0 });

        yield* first.stop;
        yield* reconnect(
          startServer(home, serverDir, [
            withUi,
            naming("todo", file),
            naming("notes", `${home}/notes.js`),
          ]),
        );
        yield* until((list) => list.length === 2 && list.every((p) => p._tag === "Loaded"));
        expect(served.counts).toStrictEqual({ builds: 1, closed: 0 });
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
        expect(served.counts).toStrictEqual({ builds: 1, closed: 1 });

        yield* second.stop;
        yield* writeFile(file, textB);
        yield* reconnect(startServer(home, serverDir, [withUi, naming("todo", file)]));
        yield* until(loaded("acme/todo", sha256Of(textB)));
        expect(served.counts).toStrictEqual({ builds: 2, closed: 1 });
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "opened while pico/server is down, runs the plugins it ran last from the device store, and never imports a stored bundle whose text does not match its sha256",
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
        const notes = sha256Of(notesText);
        yield* Context.get(store, KeyValueStore.KeyValueStore).set(
          `bundle/${notes}`,
          "// tampered\n",
        );
        served.imported.length = 0;

        const { until } = yield* pluginsWith(undefined, store, served.importBundle);
        const plugins = yield* until((list) => list.length === 2);
        expect(
          plugins.map((plugin) => (plugin._tag === "Broken" ? plugin.problem : plugin._tag)),
        ).toStrictEqual([
          `the bundle of acme/notes failed its checksum: wanted sha256 ${notes} but got ${sha256Of("// tampered\n")}`,
          "Loaded",
        ]);
        expect(served.imported).toStrictEqual([textA]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect("names a plugin whose ui module does not export a layer and Features as tabs", () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      yield* writeFile(`${home}/todo.js`, textA);
      const served = bundles([], { [textA]: { tabs: ["acme/todo/list"] } });
      yield* startServer(home, serverDir, [withUi, naming("todo", `${home}/todo.js`)]);
      const { until } = yield* pluginsWith(serverDir, yield* deviceStore, served.importBundle);
      expect(yield* until((plugins) => plugins.length === 1)).toMatchObject([
        {
          _tag: "Broken",
          problem:
            "the ui module of acme/todo does not provide an export named 'layer' and exports 'tabs' that are not all Features",
        },
      ]);
    }).pipe(Effect.scoped),
  );
});
