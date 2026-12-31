import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TodoUi from "@acme/todo/ui";
import { warningsInto } from "@usepico/kernel/testing";
import { FirstOpen, UiPlugin } from "@usepico/ui/client";
import {
  firstOpenIn,
  PresetFailed,
  type Plugin,
  presetsOf,
  stillLoading,
} from "@usepico/ui-page/front-end";
import { picoHome, startServer } from "@usepico/ui-page/testing";
import {
  bundles,
  deviceStore,
  listing,
  loaded,
  pluginsWith,
  sha256Of,
  textA,
  uiModule,
} from "../../test/plugins.ts";

const todoList = { feature: "acme/todo/list", props: {} };

it.effect(
  "a preset of a loaded plugin gives its label, its sidebar as the tab it opens with no props and its Panels, runs its tabs once in the caller's scope, and fails with PresetFailed after a warning that names the plugin",
  () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      yield* startServer(home, serverDir, []);
      const events: Array<string> = [];
      const made = UiPlugin.preset({
        id: "acme/todo/overview",
        label: "Overview",
        note: "The list on the left",
        sidebar: TodoUi.default.sidebars[0] ?? (undefined as never),
        panels: {
          row: [{ panel: "main" }, { panel: "side", share: 0.3, min: 320, max: 480 }],
        },
        tabs: Effect.gen(function* () {
          yield* Effect.addFinalizer((exit) =>
            Effect.sync(() => void events.push(Exit.isSuccess(exit) ? "kept" : "undone")),
          );
          events.push("ran");
          return { main: [todoList] };
        }),
      });
      const broken = UiPlugin.preset({
        id: "acme/todo/broken",
        label: "Broken",
        panels: { panel: "main" },
        tabs: Effect.die("no list today"),
      });
      const { importBundle } = bundles([], {
        [textA]: uiModule("acme/todo", Layer.empty, [], Stream.empty, [], [made, broken]),
      });
      const source = listing(importBundle);
      source.set([{ plugin: "acme/todo", text: textA }]);
      const { until } = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
      const list = yield* until(loaded("acme/todo", sha256Of(textA)));
      const [overview, fails] = presetsOf(list);
      expect([overview?.plugin, overview?.id, overview?.label, overview?.note]).toStrictEqual([
        "acme/todo",
        "acme/todo/overview",
        "Overview",
        "The list on the left",
      ]);
      expect(overview?.sidebar).toStrictEqual(todoList);
      expect(overview?.panels).toStrictEqual(made.panels);

      const scope = yield* Scope.make();
      expect(
        yield* (overview?.tabs ?? Effect.die("no preset")).pipe(Scope.provide(scope)),
      ).toStrictEqual({
        main: [todoList],
      });
      expect(events).toStrictEqual(["ran"]);
      yield* Scope.close(scope, Exit.void);
      expect(events).toStrictEqual(["ran", "kept"]);

      const warnings: Array<string> = [];
      const failure = yield* Effect.flip(
        Effect.scoped(fails?.tabs ?? Effect.die("no preset")).pipe(
          Effect.provide(warningsInto(warnings)),
        ),
      );
      expect(failure).toStrictEqual(new PresetFailed({ label: "Broken" }));
      expect(warnings).toStrictEqual(['acme/todo could not lay out "Broken"']);
    }).pipe(Effect.scoped),
  30_000,
);

it.effect(
  "a preset of a plugin that left the list is interrupted, and the layer of its plugin stays open while its tabs run",
  () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      const server = yield* startServer(home, serverDir, []);
      const events: Array<string> = [];
      const slow = UiPlugin.preset({
        id: "acme/todo/slow",
        label: "Slow",
        panels: { panel: "main" },
        tabs: Effect.andThen(
          Effect.sync(() => void events.push("started")),
          Effect.never,
        ),
      });
      const { importBundle } = bundles([], {
        [textA]: uiModule(
          "acme/todo",
          Layer.effectDiscard(
            Effect.addFinalizer(() => Effect.sync(() => void events.push("closed"))),
          ),
          [],
          Stream.empty,
          [],
          [slow],
        ),
      });
      const source = listing(importBundle);
      source.set([{ plugin: "acme/todo", text: textA }]);
      const { until, reconnect } = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
      const list = yield* until(loaded("acme/todo", sha256Of(textA)));
      const [preset] = presetsOf(list);
      const running = yield* Effect.forkScoped(
        Effect.scoped(preset?.tabs ?? Effect.die("no preset")),
      );
      yield* Effect.yieldNow.pipe(Effect.repeat({ times: 200 }));
      expect(events).toStrictEqual(["started"]);
      yield* server.stop;
      source.set([]);
      yield* reconnect(startServer(home, serverDir, []));
      yield* until((plugins) => plugins.length === 0);
      yield* Effect.yieldNow.pipe(Effect.repeat({ times: 200 }));
      expect(events).toStrictEqual(["started"]);
      yield* Fiber.interrupt(running);
      yield* Effect.yieldNow.pipe(Effect.repeat({ times: 200 }));
      expect(events).toStrictEqual(["started", "closed"]);
      const late = yield* Effect.forkScoped(Effect.scoped(preset?.tabs ?? Effect.die("no preset")));
      expect((yield* Fiber.await(late))._tag).toBe("Failure");
      expect(events).toStrictEqual(["started", "closed"]);
    }).pipe(Effect.scoped),
  30_000,
);

const handled = (id: string | null): Plugin => ({
  _tag: "Loaded",
  plugin: "acme/mine",
  id: "a".repeat(64),
  context: Context.empty(),
  replaces: Context.empty(),
  tabs: [],
  openers: Stream.empty,
  sidebars: [],
  titles: [],
  marks: [],
  hooks: [FirstOpen.on("final", () => id)],
  commands: [],
  presets: [],
  bar: [],
  stylesheet: "",
  hold: Effect.succeed(true),
});

const first = (values: Stream.Stream<string | null>) =>
  Effect.map(Stream.runHead(values), Option.getOrNull);

it.effect("firstOpenIn gives the first-open hook's value over one list of plugins alone", () =>
  Effect.gen(function* () {
    expect(yield* first(firstOpenIn([]))).toBeNull();
    expect(yield* first(firstOpenIn([handled("acme/mine/layout")]))).toBe("acme/mine/layout");
    expect(yield* first(firstOpenIn([handled(null)]))).toBeNull();
  }),
);

it("a plugin whose code is still loading may hold more presets, and one that failed for good does not", () => {
  const broken = (loading: false | "brief" | "slow"): Plugin => ({
    _tag: "Broken",
    plugin: "acme/slow",
    problem: "it is not here",
    loading,
  });
  expect(stillLoading([])).toBe(false);
  expect(stillLoading([broken(false), handled(null)])).toBe(false);
  expect(stillLoading([handled(null), broken("slow")])).toBe(true);
  expect(stillLoading([handled(null), broken("brief")])).toBe(true);
});
