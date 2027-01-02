// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Feature from "effect/ui/Feature";
import * as Query from "effect/ui/Query";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as TodoUi from "@acme/todo/ui";
import { Daemon, Entries, Layout, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs, noEntries } from "@usepico/ui/testing";
import {
  Connection,
  FrontEnd,
  LayoutLive,
  type OpenRequest,
  type Plugin,
  Plugins,
  PluginSource,
  shownTabs,
} from "@usepico/ui-page/front-end";
import { makeTabRoots, planRoot } from "@usepico/ui-page/roots";
import { deviceDbAt } from "@usepico/ui-page/testing";
import { PlaceStore } from "./service/places/place-store.ts";
import { TabPlace } from "@usepico/ui/client";

const sha = (digit: string) => digit.repeat(64);

// The todo fixture's ui module, loaded as id into a Plugin, over a Daemon whose acme/todo/watch
// answers todos once, with the window's Layout sending its requests to requests, and with hold as
// the hold of its layer.
const todoFrom = (
  id: string,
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
                Layer.succeed(UiPlugin.Loaded, { changes: Stream.never, openers: Stream.never }),
                noEntries,
                memoryDrafts(),
                memoryCopies(),
                memoryTabs(),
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
      plugin: "acme/todo",
      id,
      context,
      replaces: Context.empty(),
      tabs: TodoUi.default.tabs,
      openers: Stream.empty,
      sidebars: TodoUi.default.sidebars,
      titles: [],
      marks: [],
      hooks: [],
      commands: [],
      presets: [],
      bar: [],
      stylesheet: "",
      hold,
    }),
  );

class Hello extends Feature.Service<Hello>()("acme/greet/hello", { props: Schema.Struct({}) }) {}

const saying = (word: string) =>
  Html.component({
    name: "Saying",
    props: Schema.Struct({}),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({ init: () => ({}), update: ($) => $.model, view: (h) => h.p(word) });

class Note extends Feature.Service<Note>()("acme/note/page", {
  props: Schema.Struct({ name: Schema.String }),
}) {}

const placeOfNote: { current: Context.Service.Shape<typeof TabPlace> | undefined } = {
  current: undefined,
};

// Says its name above a field that holds what was typed, and hands out the TabPlace its root gets.
const noteFrom = () =>
  pluginFrom("acme/note", {
    features: Note.toLayer(
      Html.component({
        name: "Note",
        props: Note.props,
        model: Schema.Struct({}),
        message: Schema.Never,
      }).make({
        init: () => ({}),
        update: ($) => $.model,
        subscriptions: () => [
          Subscription.make("place", "once", () =>
            Stream.unwrap(
              Effect.map(Effect.service(TabPlace), (place) => {
                placeOfNote.current = place;
                return Stream.empty;
              }),
            ),
          ),
        ],
        view: (h) => h.div.children(h.p(h.props.name), h.input.attr("aria-label", "Draft")),
      }),
    ),
  });

// A plugin whose features layer built features and whose replaces layer built replaces.
const pluginFrom = (
  plugin: string,
  layers: {
    readonly features?: Layer.Layer<never>;
    readonly replaces?: Layer.Layer<never>;
  },
  id = sha("b"),
) =>
  Effect.map(
    Effect.all([
      Layer.build(layers.features ?? Layer.empty),
      Layer.build(layers.replaces ?? Layer.empty),
    ]),
    ([context, replaces]): Plugin => ({
      _tag: "Loaded",
      plugin: plugin,
      id,
      context: context as Context.Context<never>,
      replaces: replaces as Context.Context<never>,
      tabs: [],
      openers: Stream.empty,
      sidebars: [],
      titles: [],
      marks: [],
      hooks: [],
      stylesheet: "",
      commands: [],
      presets: [],
      bar: [],
      hold: Effect.succeed(true),
    }),
  );

// acme/greet, whose acme/greet/hello says word.
const greetFrom = (word: string, id = sha("b")) =>
  pluginFrom("acme/greet", { features: Hello.toLayer(saying(word)) }, id);

// A plugin that replaces acme/greet/hello with a header above the original.
const Original = UiPlugin.original(Hello);
const wrapperFrom = (plugin: string, header: string) =>
  pluginFrom(plugin, {
    replaces: Hello.toLayer(
      Html.component({
        name: "Wrapper",
        props: Schema.Struct({}),
        model: Schema.Struct({}),
        message: Schema.Never,
      }).make({
        init: () => ({}),
        update: ($) => $.model,
        view: (h) =>
          h.div.children(
            h.p(header),
            Original.render(h, { key: "original", props: {}, fallback: () => h.p("…") }),
          ),
      }),
    ) as unknown as Layer.Layer<Hello>,
  });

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
  plugin: "acme/frame",
  id: sha("f"),
  context: context as Context.Context<never>,
  replaces: Context.empty(),
  tabs: [],
  openers: Stream.empty,
  sidebars: [],
  titles: [],
  marks: [],
  hooks: [],
  stylesheet: "",
  commands: [],
  presets: [],
  bar: [],
  hold: Effect.succeed(true),
}));

const shown = (plan: Effect.Success<ReturnType<typeof planRoot>>) =>
  plan._tag === "Show" ? `show ${plan.feature}` : plan.text;

// Lets the window's fibers run until check holds, or a thousand times.
const settled = (check: () => boolean) =>
  Effect.yieldNow.pipe(Effect.repeat({ until: check, times: 1_000 }));

// What a context gives an effect that asks it for each of these.
const among = (context: Context.Context<never>) =>
  Object.entries({
    Daemon,
    Entries,
    Layout,
    Loaded: UiPlugin.Loaded,
    Connection,
    Plugins,
    SqlClient: SqlClient.SqlClient,
    KeyValueStore: KeyValueStore.KeyValueStore,
  }).flatMap(([name, { key }]) => (context.mapUnsafe.has(key) ? [name] : []));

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
    "keeps its key while the plugins whose Features it has keep their code, and changes it when any of them changes, comes or goes",
    () =>
      Effect.gen(function* () {
        const tab = { feature: "acme/todo/item", props: { id: "1" } };
        const key = (plugins: ReadonlyArray<Plugin>) =>
          Effect.map(planRoot(plugins, tab), ({ key }) => key);
        const greet = yield* greetFrom("Hi", sha("b"));
        const before = yield* key([yield* todoFrom(sha("a")), greet]);
        expect(yield* key([greet, yield* todoFrom(sha("a"))])).toBe(before);
        expect(yield* key([yield* todoFrom(sha("c")), greet])).not.toBe(before);
        expect(yield* key([yield* todoFrom(sha("a")), yield* greetFrom("Hi", sha("d"))])).not.toBe(
          before,
        );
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
    "builds its root again for other props with show, and keeps its root for them with follow, also through a later showPlugins",
    () =>
      Effect.gen(function* () {
        const note = yield* noteFrom();
        const roots = yield* makeTabRoots;
        const element = roots.elementOf("t1");
        document.body.append(element);
        const field = () => element.querySelector("input");
        const says = () => element.querySelector("p")?.textContent;
        yield* roots.show("t1", { feature: "acme/note/page", props: { name: "a" } });
        yield* roots.showPlugins([note]);
        yield* settled(() => says() === "a");
        const first = field();

        yield* roots.show("t1", { feature: "acme/note/page", props: { name: "b" } });
        yield* settled(() => says() === "b");
        expect(field() === first).toBe(false);

        const second = field();
        if (second !== null) second.value = "typed";
        yield* roots.follow("t1", { feature: "acme/note/page", props: { name: "c" } });
        yield* settled(() => says() === "c");
        expect([field() === second, field()?.value]).toStrictEqual([true, "typed"]);

        yield* roots.showPlugins([note]);
        yield* roots.show("t1", { feature: "acme/note/page", props: { name: "c" } });
        expect([says(), field() === second]).toStrictEqual(["c", true]);

        yield* roots.show("t1", { feature: "acme/note/page", props: { name: "d" } });
        yield* settled(() => says() === "d");
        expect(field() === second).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the place of a followed root under the content it shows now, and of a root that show replaced under its own",
    () =>
      Effect.gen(function* () {
        const kept: Array<string> = [];
        const store: Context.Service.Shape<typeof PlaceStore> = {
          of: (tab, content) => ({
            last: Effect.succeed(`read ${tab} ${content}`),
            keep: () => Effect.sync(() => void kept.push(content)),
          }),
          keepOnly: () => Effect.void,
          written: Effect.void,
        };
        const note = yield* noteFrom();
        const roots = yield* makeTabRoots.pipe(Effect.provideService(PlaceStore, store));
        document.body.append(roots.elementOf("t1"));
        const placeNow = () => placeOfNote.current;
        const at = (name: string) => ({ feature: "acme/note/page", props: { name } });
        yield* roots.show("t1", at("a"));
        yield* roots.showPlugins([note]);
        yield* settled(() => placeNow() !== undefined);
        const first = placeNow();
        yield* first?.keep(null);

        placeOfNote.current = undefined;
        yield* roots.follow("t1", at("c"));
        const lastAfter = yield* first?.last ?? Effect.succeed(null);
        yield* first?.keep(null);

        yield* roots.show("t1", at("d"));
        yield* settled(() => placeNow() !== undefined);
        yield* first?.keep(null);
        const [before, after, replaced] = [kept[0], kept[1], kept[2]];
        expect(after).not.toBe(before);
        expect(replaced).toBe(after);
        expect(lastAfter).toBe(`read t1 ${after}`);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the props a tab follows to when its root is not mounted yet, or shows why it cannot",
    () =>
      Effect.gen(function* () {
        const note = yield* noteFrom();
        const roots = yield* makeTabRoots;
        const element = roots.elementOf("t1");
        document.body.append(element);
        yield* roots.follow("t1", { feature: "acme/note/page", props: { name: "late" } });
        yield* roots.showPlugins([note]);
        yield* settled(() => element.querySelector("p")?.textContent === "late");

        yield* roots.follow("t1", { feature: "acme/note/page", props: { nme: "x" } });
        yield* settled(() => element.textContent?.startsWith("invalid props") === true);
        yield* roots.follow("t1", { feature: "acme/note/page", props: { name: "back" } });
        yield* settled(() => element.querySelector("p")?.textContent === "back");
        expect(element.querySelector("input")).not.toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps its element and state while a plugin that provides no Feature, only a Feature outside its name, or a replacement that does not apply comes or goes, and shows afresh when a Feature the window chooses changes",
    () =>
      Effect.gen(function* () {
        const todo = yield* todoFrom(sha("a"));
        const greet = yield* greetFrom("Hi");
        const hooksOnly = yield* pluginFrom("acme/hooks-only", {});
        const thief = yield* pluginFrom("acme/thief", { features: Hello.toLayer(saying("Mine")) });
        const fancy = yield* wrapperFrom("acme/fancy", "Fancy");
        const plain = yield* wrapperFrom("acme/plain", "Plain");
        const third = yield* wrapperFrom("acme/third", "Third");
        const roots = yield* makeTabRoots;
        const element = roots.elementOf("t1");
        document.body.append(element);
        yield* roots.show("t1", { feature: "acme/todo/list", props: {} });
        yield* roots.showPlugins([todo, greet, fancy, plain]);
        const input = () => element.querySelector("input");
        yield* settled(() => input() !== null);
        const typed = input();
        if (typed !== null) typed.value = "half";
        const kept = () => input() === typed && typed?.value === "half";

        yield* roots.showPlugins([todo, greet, fancy, plain, hooksOnly]);
        yield* roots.showPlugins([todo, greet, fancy, plain, thief]);
        yield* roots.showPlugins([todo, greet, fancy, plain, third]);
        yield* roots.showPlugins([todo, greet, fancy, plain]);
        expect(kept()).toBe(true);

        yield* roots.showPlugins([todo, greet, fancy]);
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
    "shows the one replacement of a Feature, in a tab and inside another plugin's Feature, with the owner's implementation where it shows the original, and the owner's while two plugins replace it or one provides it outside its name",
    () =>
      Effect.gen(function* () {
        const greet = yield* greetFrom("Hi");
        const fancy = yield* wrapperFrom("acme/fancy", "Fancy");
        const plain = yield* wrapperFrom("acme/plain", "Plain");
        const thief = yield* pluginFrom("acme/thief", { features: Hello.toLayer(saying("Mine")) });
        const frame = yield* pluginFrom("acme/frame", {
          features: Frame.toLayer(
            Html.component({
              name: "Frame",
              props: Frame.props,
              model: Schema.Struct({}),
              message: Schema.Never,
            }).make({
              init: () => ({}),
              update: ($) => $.model,
              view: (h) =>
                h.section.children(
                  Hello.render(h, { key: "hello", props: {}, fallback: () => h.p("…") }),
                ),
            }),
          ) as unknown as Layer.Layer<Frame>,
        });
        const roots = yield* makeTabRoots;
        const tab = roots.elementOf("t1");
        const framed = roots.elementOf("t2");
        document.body.append(tab, framed);
        yield* roots.show("t1", { feature: "acme/greet/hello", props: {} });
        yield* roots.show("t2", { feature: "acme/frame/page", props: {} });
        const shows = (plugins: ReadonlyArray<Plugin>, text: string) =>
          Effect.andThen(
            roots.showPlugins(plugins),
            settled(() => tab.textContent === text && framed.textContent === text),
          ).pipe(Effect.map(() => [tab.textContent, framed.textContent]));
        expect(yield* shows([greet, frame, fancy], "FancyHi")).toStrictEqual([
          "FancyHi",
          "FancyHi",
        ]);
        expect(yield* shows([greet, frame, fancy, plain], "Hi")).toStrictEqual(["Hi", "Hi"]);
        expect(yield* shows([greet, frame, thief], "Hi")).toStrictEqual(["Hi", "Hi"]);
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
      const greet = { ...(yield* greetFrom("Hi")), hold: counted };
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

  it.effect(
    "gives a component's own effects the services its plugin's layer was built with, and nothing of the window's through which they reach the device database",
    () =>
      Effect.gen(function* () {
        const given: Array<ReadonlyArray<string>> = [];
        const window: Array<ReadonlyArray<string>> = [];
        const Asking = Html.component({
          name: "Asking",
          props: Schema.Struct({}),
          model: Schema.Struct({}),
          message: UiSchema.TaggedEnum({ Never: {} }),
        }).make({
          init: () => ({}),
          update: { Never: ($) => $.model },
          view: (h) => h.p("asking"),
          subscriptions: () => [
            Subscription.make("asks", [], () =>
              Stream.unwrap(
                Effect.map(Effect.context(), (context) => {
                  given.push(among(context));
                  return Stream.never;
                }),
              ),
            ),
          ],
        });
        const services = Layer.mergeAll(
          Layer.succeed(UiPlugin.Loaded, { changes: Stream.never, openers: Stream.never }),
          Layer.succeed(Daemon, {} as never),
          noEntries,
          memoryDrafts(),
          memoryTabs(),
        );
        const greet = yield* pluginFrom("acme/greet", {
          features: Hello.toLayer(Asking).pipe(Layer.provide(services)),
        });
        // As a shell runs it: over FrontEnd, which is provided with the device database.
        yield* Layer.effectDiscard(
          Effect.gen(function* () {
            window.push(among(yield* Effect.context()));
            const roots = yield* makeTabRoots;
            document.body.append(roots.elementOf("t1"));
            yield* roots.show("t1", { feature: "acme/greet/hello", props: {} });
            yield* roots.showPlugins([greet]);
          }),
        ).pipe(
          Layer.provide(
            FrontEnd({
              source: Effect.fail({ message: "pico is not running" }),
              keyPrefix: "a/",
              plugins: Layer.succeed(PluginSource, { now: Effect.never, last: Effect.succeed([]) }),
              requests: yield* Queue.unbounded<OpenRequest>(),
              tabs: yield* shownTabs,
            }),
          ),
          Layer.provide(deviceDbAt()),
          Layer.build,
        );
        yield* settled(() => given.length > 0);
        expect(window).toStrictEqual([
          ["Daemon", "Connection", "Plugins", "SqlClient", "KeyValueStore"],
        ]);
        expect(given).toStrictEqual([["Daemon", "Entries", "Loaded"]]);
      }).pipe(Effect.scoped),
  );
});
