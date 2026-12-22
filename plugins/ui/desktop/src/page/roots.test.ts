// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as Query from "effect/ui/Query";
import * as Html from "effect/ui/html/Html";
import * as TodoUi from "@acme/todo/ui";
import { Daemon, UiPlugin } from "@usepico/ui/client";
import {
  LayoutLive,
  type OpenRequest,
  type Plugin,
  sharedFeatures,
} from "@usepico/ui-desktop/front-end";
import { makeTabRoots, planRoot } from "@usepico/ui-desktop/roots";

const sha = (digit: string) => digit.repeat(64);

// The todo fixture's ui module, loaded from sha256 as a Plugin, over a Daemon whose acme/todo/watch
// answers todos once, with the window's Layout sending its requests to requests, and with hold as
// the hold of its layer.
const todoFrom = (
  sha256: string,
  hold: Effect.Effect<boolean, never, Scope.Scope> = Effect.succeed(true),
  todos: ReadonlyArray<{ readonly id: string; readonly text: string }> = [],
  requests?: Queue.Enqueue<OpenRequest>,
) =>
  Effect.map(
    Effect.flatMap(
      requests === undefined ? Queue.unbounded<OpenRequest>() : Effect.succeed(requests),
      (sent) =>
        Layer.build(
          TodoUi.default.features.pipe(
            Layer.provide(
              Layer.mergeAll(
                Query.layer(),
                Layer.succeed(UiPlugin.Loaded, { changes: Stream.never }),
                LayoutLive(sent),
                Layer.succeed(Daemon, {
                  call: () => Effect.never,
                  subscribe: () => Stream.concat(Stream.make(todos), Stream.never),
                } as never),
              ),
            ),
          ),
        ),
    ),
    (context): Plugin => ({
      _tag: "Loaded",
      plugin: "acme/todo" as Plugin["plugin"],
      sha256: sha256 as Plugin["sha256"],
      context,
      tabs: TodoUi.default.tabs,
      features: ["acme/todo/list", "acme/todo/item", "acme/todo/edit"],
      hooks: [],
      hold,
    }),
  );

class Hello extends Feature.Service<Hello>()("acme/greet/hello", { props: Schema.Struct({}) }) {}
class Bye extends Feature.Service<Bye>()("acme/greet/bye", { props: Schema.Struct({}) }) {}

const saying = (word: string) =>
  Html.component({
    name: "Saying",
    props: Schema.Struct({}),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({ init: () => ({}), update: ($) => $.model, view: (h) => h.p(word) });

// A plugin that provides acme/greet/hello saying word, and acme/greet/bye too when bye is given.
const greetFrom = (plugin: string, word: string, sha256 = sha("b"), bye?: string) =>
  Effect.map(
    Layer.build(
      Layer.mergeAll(
        Hello.toLayer(saying(word)),
        bye === undefined ? Layer.empty : Bye.toLayer(saying(bye)),
      ),
    ),
    (context): Plugin => ({
      _tag: "Loaded",
      plugin: plugin as Plugin["plugin"],
      sha256: sha256 as Plugin["sha256"],
      context: context as Context.Context<never>,
      tabs: [],
      features: [Hello, ...(bye === undefined ? [] : [Bye])].map(
        (feature) => feature[Feature.TypeId].name,
      ),
      hooks: [],
      hold: Effect.succeed(true),
    }),
  );

// A Feature of acme/frame that shows acme/todo's item 1 inside it.
class Frame extends Feature.Service<Frame>()("acme/frame/page", { props: Schema.Struct({}) }) {}
class Item extends Feature.Service<Item>()("acme/todo/item", {
  props: Schema.Struct({ id: Schema.String }),
}) {}

// The root's context gives the Frame its Item, so its layer needs none.
const frameLayer = Frame.toLayer(
  Html.component({
    name: "Frame",
    props: Frame.props,
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: ($) => $.model,
    view: (h) =>
      h.section
        .attr("aria-label", "Frame")
        .children(Item.render(h, { key: "item", props: { id: "1" }, fallback: () => h.p("…") })),
  }),
) as unknown as Layer.Layer<Frame>;

const frame = Effect.map(Layer.build(frameLayer), (context): Plugin => ({
  _tag: "Loaded",
  plugin: "acme/frame" as Plugin["plugin"],
  sha256: sha("f") as Plugin["sha256"],
  context: context as Context.Context<never>,
  tabs: [],
  features: ["acme/frame/page"],
  hooks: [],
  hold: Effect.succeed(true),
}));

const shown = (plan: Effect.Success<ReturnType<typeof planRoot>>) =>
  plan._tag === "Show" ? `show ${plan.feature}` : plan.text;

// Lets the window's fibers run until check holds, or a thousand times.
const settled = (check: () => boolean) =>
  Effect.yieldNow.pipe(Effect.repeat({ until: check, times: 1_000 }));

describe("the content of a tab", () => {
  it.effect(
    "is the Feature with its props, the Feature named in place of one whose props its schema rejects, or that no plugin provides it",
    () =>
      Effect.gen(function* () {
        const todo = yield* todoFrom(sha("a"));
        const plans = yield* Effect.forEach(
          [
            { feature: "acme/todo/item", props: { id: "1" } },
            { feature: "acme/todo/item", props: { sesion: 1 } },
            { feature: "pico/nobody/x", props: {} },
          ],
          (tab) => planRoot([todo], tab),
        );
        expect(plans.map(shown)).toStrictEqual([
          "show acme/todo/item",
          'invalid props for acme/todo/item: Missing key at ["id"]',
          "no plugin provides pico/nobody/x",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps its key while the plugins whose Features it has keep their sha256s, and changes it when any of them changes, comes or goes",
    () =>
      Effect.gen(function* () {
        const tab = { feature: "acme/todo/item", props: { id: "1" } };
        const key = (plugins: ReadonlyArray<Plugin>) =>
          Effect.map(planRoot(plugins, tab), ({ key }) => key);
        const greet = yield* greetFrom("acme/greet", "Hi", sha("b"));
        const before = yield* key([yield* todoFrom(sha("a")), greet]);
        expect(yield* key([greet, yield* todoFrom(sha("a"))])).toBe(before);
        expect(yield* key([yield* todoFrom(sha("c")), greet])).not.toBe(before);
        expect(
          yield* key([yield* todoFrom(sha("a")), yield* greetFrom("acme/greet", "Hi", sha("d"))]),
        ).not.toBe(before);
        expect(yield* key([yield* todoFrom(sha("a"))])).not.toBe(before);
        expect(yield* key([])).not.toBe(before);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks the window's layout to open what a plugin component opens with Layout.open, naming the tab it runs in",
    () =>
      Effect.gen(function* () {
        const requests = yield* Queue.unbounded<OpenRequest>();
        const todo = yield* todoFrom(
          sha("a"),
          undefined,
          [{ id: "1", text: "buy milk" }],
          requests,
        );
        const roots = yield* makeTabRoots;
        const element = roots.elementOf("t1");
        document.body.append(element);
        yield* roots.show("t1", { feature: "acme/todo/list", props: {} });
        yield* roots.showPlugins([todo]);
        const milk = () =>
          [...element.querySelectorAll("button")].find((b) => b.textContent === "buy milk");
        yield* settled(() => milk() !== undefined);
        milk()?.click();
        expect(yield* Queue.take(requests)).toStrictEqual({
          feature: "acme/todo/item",
          props: { id: "1" },
          where: "beside",
          caller: "t1",
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps its element and state while its key stays, and holds its plugin's layer until the tab is gone",
    () =>
      Effect.gen(function* () {
        let open = true;
        let holders = 0;
        const todo = yield* todoFrom(
          sha("a"),
          Effect.acquireRelease(
            Effect.sync(() => {
              if (open) holders += 1;
              return open;
            }),
            (held) =>
              Effect.sync(() => {
                if (held) holders -= 1;
              }),
          ),
        );
        const roots = yield* makeTabRoots;
        const element = roots.elementOf("t1");
        document.body.append(element);
        yield* roots.show("t1", { feature: "acme/todo/list", props: {} });
        yield* roots.showPlugins([todo]);
        const input = () => element.querySelector("input");
        yield* settled(() => input() !== null);
        const typed = input();
        if (typed !== null) typed.value = "half";
        expect(holders).toBe(1);

        yield* roots.showPlugins([todo]);
        expect([roots.elementOf("t1") === element, input() === typed, holders]).toStrictEqual([
          true,
          true,
          1,
        ]);

        yield* roots.showPlugins([]);
        yield* settled(() => element.textContent === "no plugin provides acme/todo/list");
        expect(holders).toBe(0);

        open = false;
        yield* roots.showPlugins([todo]);
        expect([element.textContent, holders]).toStrictEqual(["", 0]);

        open = true;
        yield* roots.showPlugins([todo]);
        yield* settled(() => input() !== null);
        yield* roots.keepOnly(() => false);
        expect([element.isConnected, holders]).toStrictEqual([false, 0]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps its element and state while a plugin that provides no Feature, or only Features a plugin first by name provides, comes or goes, and shows afresh when the plugin that provides a Feature changes",
    () =>
      Effect.gen(function* () {
        const todo = yield* todoFrom(sha("a"));
        const hooksOnly: Plugin = {
          _tag: "Loaded",
          plugin: "acme/hooks-only" as Plugin["plugin"],
          sha256: sha("e") as Plugin["sha256"],
          context: Context.empty(),
          tabs: [],
          features: [],
          hooks: [],
          hold: Effect.succeed(true),
        };
        const alpha = yield* greetFrom("acme/alpha", "Alpha");
        const zeta = yield* greetFrom("acme/zeta", "Zeta");
        const roots = yield* makeTabRoots;
        const element = roots.elementOf("t1");
        document.body.append(element);
        yield* roots.show("t1", { feature: "acme/todo/list", props: {} });
        yield* roots.showPlugins([todo, alpha]);
        const input = () => element.querySelector("input");
        yield* settled(() => input() !== null);
        const typed = input();
        if (typed !== null) typed.value = "half";
        const kept = () => input() === typed && typed?.value === "half";

        yield* roots.showPlugins([todo, alpha, hooksOnly]);
        yield* roots.showPlugins([todo, alpha, zeta]);
        yield* roots.showPlugins([todo, alpha]);
        expect(kept()).toBe(true);

        yield* roots.showPlugins([todo, zeta]);
        yield* settled(() => input() !== null && input() !== typed);
        expect(input()?.value).toBe("");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows a Feature that shows another plugin's Feature, as every loaded plugin's Features are in each root",
    () =>
      Effect.gen(function* () {
        const todo = yield* todoFrom(sha("a"), undefined, [{ id: "1", text: "buy milk" }]);
        const roots = yield* makeTabRoots;
        const element = roots.elementOf("t1");
        document.body.append(element);
        yield* roots.show("t1", { feature: "acme/frame/page", props: {} });
        yield* roots.showPlugins([yield* frame, todo]);
        yield* settled(() => element.textContent?.includes("buy milk") === true);
        expect(element.querySelector('section[aria-label="Frame"]')?.textContent).toContain(
          "buy milk",
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the Feature of the first plugin by name of those that provide it, and names each Feature two plugins provide",
    () =>
      Effect.gen(function* () {
        const plugins = [
          yield* greetFrom("acme/zeta", "Zeta", sha("b"), "Bye"),
          yield* greetFrom("acme/alpha", "Alpha"),
          yield* todoFrom(sha("a")),
        ];
        const roots = yield* makeTabRoots;
        const element = roots.elementOf("t1");
        document.body.append(element);
        yield* roots.show("t1", { feature: "acme/greet/hello", props: {} });
        yield* roots.showPlugins(plugins);
        yield* settled(() => element.textContent !== "");
        expect(element.textContent).toBe("Alpha");
        expect(sharedFeatures(plugins)).toStrictEqual([
          "acme/alpha, acme/zeta each provide the Feature acme/greet/hello; the window uses the one of acme/alpha, the first by plugin name",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("holds the layer of every plugin whose Feature it has while it shows a Feature", () =>
    Effect.gen(function* () {
      let holders = 0;
      const counted = Effect.acquireRelease(
        Effect.sync(() => {
          holders += 1;
          return true;
        }),
        () =>
          Effect.sync(() => {
            holders -= 1;
          }),
      );
      const greet = { ...(yield* greetFrom("acme/greet", "Hi")), hold: counted };
      const todo = yield* todoFrom(sha("a"), counted);
      const roots = yield* makeTabRoots;
      const element = roots.elementOf("t1");
      document.body.append(element);
      yield* roots.show("t1", { feature: "acme/greet/hello", props: {} });
      yield* roots.showPlugins([greet, todo]);
      yield* settled(() => element.textContent === "Hi");
      expect(holders).toBe(2);
      yield* roots.keepOnly(() => false);
      expect(holders).toBe(0);
    }).pipe(Effect.scoped),
  );
});
