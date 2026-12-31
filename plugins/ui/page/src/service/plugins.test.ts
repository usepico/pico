import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Feature from "effect/ui/Feature";
import * as Query from "effect/ui/Query";
import * as Html from "effect/ui/html/Html";
import type { Plugin } from "@usepico/ui-page/front-end";
import { tabRows } from "@usepico/ui-page/menu";
import { planRoot } from "@usepico/ui-page/roots";
import { Copies } from "@usepico/ui/client";
import { picoHome, startServer } from "@usepico/ui-page/testing";
import {
  Review,
  bundles,
  copiesByPlugin,
  deviceStore,
  failureReader,
  failuresWhere,
  listing,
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

const todo = (text: string) => ({ plugin: "acme/todo", text });
const notes = { plugin: "acme/notes", text: notesText };

describe("the plugins the window runs", () => {
  it.effect(
    "publishes no list before the first one pico/server or the device store gives, so a tab never shows its plugin as missing while the window starts",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        yield* startServer(home, serverDir, []);
        const served = bundles([textA]);
        const source = listing(served.importBundle);
        source.set([todo(textA)]);
        const { first } = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
        expect(problems(yield* first)).toStrictEqual(["Loaded"]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "gives each plugin's layer Copies that reach only the copies under the plugin's own name",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        yield* startServer(home, serverDir, []);
        const keeping = (plugin: string, byte: number) =>
          uiModule(
            plugin,
            Layer.effectDiscard(
              Effect.flatMap(Effect.service(Copies), (copies) =>
                Effect.flatMap(copies.begin, (began) =>
                  copies.put("same-key", "part", {
                    meta: plugin,
                    data: Uint8Array.of(byte),
                    began,
                  }),
                ),
              ),
            ),
          );
        const served = bundles([], {
          "// one": keeping("acme/one", 1),
          "// two": keeping("acme/two", 2),
        });
        const source = listing(served.importBundle);
        source.set([
          { plugin: "acme/one", text: "// one" },
          { plugin: "acme/two", text: "// two" },
        ]);
        const copies = copiesByPlugin();
        const { until } = yield* pluginsWith(
          serverDir,
          yield* deviceStore,
          source.layer,
          copies.layer,
        );
        yield* until((list) => list.length === 2 && list.every((p) => p._tag === "Loaded"));
        const ownOf = (plugin: string) => copies.held.get(plugin)?.get("same-key")?.get("part");
        expect(ownOf("acme/one")).toStrictEqual({
          meta: "acme/one",
          data: Uint8Array.of(1),
          began: 1,
        });
        expect(ownOf("acme/two")).toStrictEqual({
          meta: "acme/two",
          data: Uint8Array.of(2),
          began: 1,
        });
        expect([...copies.held.keys()].toSorted()).toStrictEqual(["acme/one", "acme/two"]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "imports each listed module once and builds its layer once, and keeps it across a reconnect while its id is unchanged",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const served = bundles([textA]);
        const source = listing(served.importBundle);
        source.set([todo(textA)]);
        const first = yield* startServer(home, serverDir, []);
        const { until, reconnect } = yield* pluginsWith(
          serverDir,
          yield* deviceStore,
          source.layer,
        );
        yield* until(loaded("acme/todo", sha256Of(textA)));
        expect(served.events).toStrictEqual(["build A"]);

        yield* first.stop;
        source.set([todo(textA), notes]);
        yield* reconnect(startServer(home, serverDir, []));
        yield* until((list) => list.length === 2 && list.every((p) => p._tag === "Loaded"));
        expect(served.events).toStrictEqual(["build A"]);
        expect(served.imported).toStrictEqual([textA, notesText]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "closes the layer of a plugin no longer listed, and loads a changed module in place of the old one",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const served = bundles([textA, textB]);
        const source = listing(served.importBundle);
        source.set([todo(textA)]);
        const first = yield* startServer(home, serverDir, []);
        const { until, reconnect } = yield* pluginsWith(
          serverDir,
          yield* deviceStore,
          source.layer,
        );
        yield* until(loaded("acme/todo", sha256Of(textA)));

        yield* first.stop;
        source.set([]);
        const second = yield* startServer(home, serverDir, []);
        yield* reconnect(Effect.void);
        yield* until((plugins) => plugins.length === 0);
        yield* settled(() => served.events.length === 2);
        expect(served.events).toStrictEqual(["build A", "close A"]);

        yield* second.stop;
        source.set([todo(textB)]);
        yield* reconnect(startServer(home, serverDir, []));
        yield* until(loaded("acme/todo", sha256Of(textB)));
        expect(served.events).toStrictEqual(["build A", "close A", "build B"]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "lists a plugin that replaces an old one as loading, without a note to tell, until its code answers",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const served = bundles([textA, textB]);
        const gate = yield* Deferred.make<void>();
        const source = listing((text) =>
          text === textB
            ? Effect.andThen(Deferred.await(gate), served.importBundle(text))
            : served.importBundle(text),
        );
        source.set([todo(textA)]);
        const first = yield* startServer(home, serverDir, []);
        const { until, reconnect } = yield* pluginsWith(
          serverDir,
          yield* deviceStore,
          source.layer,
        );
        yield* until(loaded("acme/todo", sha256Of(textA)));

        yield* first.stop;
        source.set([todo(textB)]);
        yield* reconnect(startServer(home, serverDir, []));
        const between = yield* until((plugins) =>
          plugins.every((plugin) => plugin._tag !== "Loaded"),
        );
        expect(between).toMatchObject([{ _tag: "Broken", plugin: "acme/todo", loading: "brief" }]);
        const rows = tabRows({ plugins: between, openers: [] }, () => {});
        expect(rows.filter((row) => row._tag === "Note" && row.tone === "problem")).toStrictEqual(
          [],
        );

        yield* Deferred.succeed(gate, undefined);
        yield* until(loaded("acme/todo", sha256Of(textB)));
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "keeps the layer of a plugin that left the list open while a root holds it, lets no new root hold it, and builds its replacement only after it closed",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const served = bundles([textA, textB]);
        const source = listing(served.importBundle);
        source.set([todo(textA)]);
        const first = yield* startServer(home, serverDir, []);
        const { until, reconnect } = yield* pluginsWith(
          serverDir,
          yield* deviceStore,
          source.layer,
        );
        const old = loadedFrom(
          "acme/todo",
          sha256Of(textA),
        )(yield* until(loaded("acme/todo", sha256Of(textA))));
        if (old?._tag !== "Loaded") return yield* Effect.die("acme/todo did not load");
        const root = yield* Scope.make();
        expect(yield* Scope.provide(old.hold, root)).toBe(true);

        yield* first.stop;
        source.set([todo(textB)]);
        yield* reconnect(startServer(home, serverDir, []));
        yield* until((plugins) => plugins.every((plugin) => plugin._tag !== "Loaded"));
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
    "gives a changed module a query cache of its own, so its queries answer with its definitions rather than the old module's",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const served = bundles([], { [textA]: reviewOld, [textB]: reviewNew });
        const source = listing(served.importBundle);
        source.set([todo(textA)]);
        const first = yield* startServer(home, serverDir, []);
        const { until, reconnect } = yield* pluginsWith(
          serverDir,
          yield* deviceStore,
          source.layer,
        );
        const before = yield* until(loaded("acme/todo", sha256Of(textA)));
        expect(yield* reviewOf(before[0])).toBe("old version");

        yield* first.stop;
        source.set([todo(textB)]);
        yield* reconnect(startServer(home, serverDir, []));
        const after = yield* until(loaded("acme/todo", sha256Of(textB)));
        expect(yield* reviewOf(after[0])).toBe(42);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "opened while pico/server is down, runs the plugins its source ran last, and runs the source's list once pico/server is back",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const store = yield* deviceStore;
        const served = bundles([textA]);
        const source = listing(served.importBundle);
        source.set([todo(textA), notes]);
        yield* Effect.gen(function* () {
          yield* startServer(home, serverDir, []);
          const { until } = yield* pluginsWith(serverDir, store, source.layer);
          yield* until((plugins) => plugins.length === 2);
        }).pipe(Effect.scoped);

        source.set([todo(textA)]);
        const { until, reconnect } = yield* pluginsWith(serverDir, store, source.layer);
        yield* until((list) => list.length === 2 && list.every((p) => p._tag === "Loaded"));
        yield* reconnect(startServer(home, serverDir, []));
        yield* until((list) => list.length === 1 && loaded("acme/todo", sha256Of(textA))(list));
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "opened while pico/server is up, runs only the plugins its source lists now, never one it ran last",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const store = yield* deviceStore;
        const served = bundles([textA], { [notesText]: { tabs: [] } });
        const asked: Array<string> = [];
        const source = listing((text) => {
          asked.push(text);
          return served.importBundle(text);
        });
        source.set([todo(textA), notes]);
        yield* Effect.gen(function* () {
          yield* startServer(home, serverDir, []);
          const { until } = yield* pluginsWith(serverDir, store, source.layer);
          yield* until((plugins) => plugins.length === 2);
        }).pipe(Effect.scoped);
        asked.length = 0;

        source.set([todo(textA)]);
        yield* startServer(home, serverDir, []);
        const { until } = yield* pluginsWith(serverDir, store, source.layer);
        yield* until((list) => list.length === 1 && loaded("acme/todo", sha256Of(textA))(list));
        expect(asked).not.toContain(notesText);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect("loads a plugin its source lists twice once, as the page holds one module for it", () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      const served = bundles([textA]);
      const source = listing(served.importBundle);
      source.set([todo(textA), todo(textA)]);
      yield* startServer(home, serverDir, []);
      const { until } = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
      const list = yield* until(
        (plugins) => plugins.length > 0 && plugins.every((p) => p._tag === "Loaded"),
      );
      expect(list.map((p) => p._tag === "Loaded" && p.plugin)).toStrictEqual(["acme/todo"]);
      expect(served.imported).toStrictEqual([textA]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "imports each module once per window: across three reconnects it imports again neither a module whose import failed, nor a ui module that is not valid, nor one whose layer failed to build, and builds that layer again until it builds",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const badText = "// acme/bad, throws when imported\n";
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
        const source = listing(served.importBundle);
        source.set([todo(textA), notes, { plugin: "acme/bad", text: badText }]);
        let server = yield* startServer(home, serverDir, []);
        const restart = Effect.map(startServer(home, serverDir, []), (next) => {
          server = next;
        });
        const { until, reconnect } = yield* pluginsWith(
          serverDir,
          yield* deviceStore,
          source.layer,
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
    "imports a module that two plugins share once, and names each of them when the import failed",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const badText = "// throws when imported\n";
        yield* startServer(home, serverDir, []);
        const served = bundles([]);
        const source = listing(served.importBundle);
        source.set([
          { plugin: "acme/notes", text: badText },
          { plugin: "acme/bad", text: badText },
        ]);
        const { first } = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
        expect(problems(yield* first).toSorted()).toStrictEqual([
          `the ui module of acme/bad failed to load: no module ${badText}`,
          `the ui module of acme/notes failed to load: no module ${badText}`,
        ]);
        expect(served.imported).toStrictEqual([badText]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "names a plugin whose ui module has no default export made by UiPlugin.define, and one whose UiPlugin is another plugin's",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const served = bundles([], {
          [textA]: { default: { layer: Layer.empty, tabs: [] } },
          [notesText]: uiModule("acme/todo", Layer.empty),
        });
        yield* startServer(home, serverDir, []);
        const source = listing(served.importBundle);
        source.set([todo(textA), notes]);
        const { until } = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
        expect(problems(yield* until((plugins) => plugins.length === 2))).toStrictEqual([
          "the ui module of acme/todo does not provide a default export made by UiPlugin.define",
          "the ui module of acme/notes declares its plugin as acme/todo, but acme/notes registered it",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "tells every plugin through UiPlugin.LoadFailures why each plugin whose code failed to load did not, in a line with no stack, and says nothing of one that loads or that pico lists as off",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const served = bundles([], {
          "no default": { default: { layer: Layer.empty, tabs: [] } },
          "wrong name": uiModule("acme/other", Layer.empty),
          "dying layer": uiModule(
            "acme/dies",
            Layer.effectDiscard(Effect.die(new Error("no key"))),
          ),
          reader: failureReader,
        });
        yield* startServer(home, serverDir, []);
        const source = listing(served.importBundle);
        source.set([
          { plugin: "acme/throws", text: "missing" },
          { plugin: "acme/plain", text: "no default" },
          { plugin: "acme/named", text: "wrong name" },
          { plugin: "acme/dies", text: "dying layer" },
          { plugin: "acme/reader", text: "reader" },
          notes,
        ]);
        const { until } = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
        const plugins = yield* until((list) => list.length === 6);
        const failures = yield* failuresWhere(plugins, (list) => list.length === 4);
        expect(failures).toStrictEqual([
          { plugin: "acme/throws", reason: "no module missing" },
          { plugin: "acme/plain", reason: "it has no default export made by UiPlugin.define" },
          { plugin: "acme/named", reason: "it declares its plugin as acme/other, not acme/named" },
          { plugin: "acme/dies", reason: "Error: no key" },
        ]);
      }).pipe(Effect.scoped),
    30_000,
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
          }).make({
            init: () => ({}),
            update: ($) => $.model,
            view: (h) => h.p("hello"),
          }),
        );
        const { home, serverDir } = yield* picoHome;
        const served = bundles([], {
          [notesText]: uiModule("acme/notes", hello),
        });
        yield* startServer(home, serverDir, []);
        const source = listing(served.importBundle);
        source.set([notes]);
        const { until } = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
        const plan = yield* planRoot(yield* until(loaded("acme/notes", sha256Of(notesText))), {
          feature: "acme/notes/hello",
          props: {},
        });
        expect(plan._tag === "Show" ? plan.feature : plan.text).toBe("acme/notes/hello");
      }).pipe(Effect.scoped),
    30_000,
  );
});
