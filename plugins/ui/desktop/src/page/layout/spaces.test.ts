// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import * as Query from "effect/ui/Query";
import * as Html from "effect/ui/html/Html";
import * as TodoUi from "@acme/todo/ui";
import { Daemon, Layout, UiPlugin } from "@usepico/ui/client";
import { noEntries } from "@usepico/ui/testing";
import { LayoutStore } from "@usepico/ui-desktop/front-end";
import { showLayout } from "@usepico/ui-desktop/layout";
import { LayoutLive, type OpenRequest, type Plugin, Plugins } from "@usepico/ui-page/front-end";

const home = { _tag: "Home", serverDir: "/home/a/server" } as const;
const layoutKey = `${home.serverDir}/pico/ui/layout`;

// The todo fixture's ui module as a loaded Plugin, over a Daemon that never answers.
const todo = Effect.map(
  Layer.build(
    TodoUi.default.features.pipe(
      Layer.provide(
        Layer.mergeAll(
          Query.layer(),
          Layer.succeed(UiPlugin.Loaded, { changes: Stream.never }),
          noEntries,
          LayoutLive(Effect.runSync(Queue.unbounded<OpenRequest>())),
          Layer.succeed(Daemon, {
            call: () => Effect.never,
            subscribe: () => Stream.never,
          } as never),
        ),
      ),
    ),
  ),
  (context): Plugin => ({
    _tag: "Loaded",
    plugin: "acme/todo" as Plugin["plugin"],
    sha256: "a".repeat(64) as Plugin["sha256"],
    context,
    replaces: Context.empty(),
    tabs: TodoUi.default.tabs,
    hooks: [],
    stylesheet: "",
    hold: Effect.succeed(true),
  }),
);

// Its props decode from {} to defaults, and encode a number as a string.
class Greeting extends Feature.Service<Greeting>()("acme/greet/hello", {
  props: Schema.Struct({
    name: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("anonymous"))),
    times: Schema.FiniteFromString.pipe(Schema.withDecodingDefaultKey(Effect.succeed("1"))),
  }),
}) {}

// Listed in the greet plugin's tabs without UiPlugin.define's type, which would reject it.
class Letter extends Feature.Service<Letter>()("acme/greet/letter", {
  props: Schema.Struct({ to: Schema.String }),
}) {}

const Hello = Html.component({
  name: "Hello",
  props: Greeting.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.p(`Hello ${h.props.name}`),
});

const greeting = Effect.map(Layer.build(Greeting.toLayer(Hello)), (context): Plugin => ({
  _tag: "Loaded",
  plugin: "acme/greet" as Plugin["plugin"],
  sha256: "b".repeat(64) as Plugin["sha256"],
  context,
  replaces: Context.empty(),
  tabs: [Greeting, Letter],
  hooks: [],
  stylesheet: "",
  hold: Effect.succeed(true),
}));

// Shows the window's layout in a fresh document until the returned close, over the device store of
// the caller's context, carrying out the requests offered to the returned requests.
const showWith = (
  lists: (plugins: ReadonlyArray<Plugin>) => Stream.Stream<ReadonlyArray<Plugin>>,
) =>
  Effect.gen(function* () {
    const requests = yield* Queue.unbounded<OpenRequest>();
    const plugins = [yield* todo, yield* greeting];
    const scope = yield* Scope.make();
    document.body.replaceChildren();
    const container = document.createElement("div");
    document.body.append(container);
    yield* showLayout(container, requests).pipe(
      Effect.provideService(Plugins, Plugins.of({ plugins: lists(plugins) })),
      Scope.provide(scope),
    );
    return { container, requests, plugins, close: Scope.close(scope, Exit.void) };
  });

// What the window's layout is asked when a component in no tab runs the Layout.open command.
const requestOf = (command: { readonly args: unknown }): OpenRequest => ({
  ...Schema.decodeUnknownSync(
    Schema.Struct({
      feature: Schema.String,
      props: Schema.Unknown,
      where: Schema.Literals(["tab", "beside", "replace", "space"]),
    }),
  )(command.args),
  caller: null,
});

const show = showWith((plugins) => Stream.make(plugins));

const settled = (check: () => boolean) =>
  Effect.yieldNow.pipe(Effect.repeat({ until: check, times: 1_000 }));

// Each Space's title, the current one marked, and each Panel of the current Space as its tabs.
const shownIn = (container: HTMLElement) => ({
  spaces: [...container.querySelectorAll(".pico-space-title")].map(
    (title) => `${title.textContent}${title.getAttribute("aria-pressed") === "true" ? " *" : ""}`,
  ),
  panels: [...container.querySelectorAll(".pico-space-dock:not([hidden]) .dv-groupview")].map(
    (group) => [...group.querySelectorAll(".dv-tab")].map((tab) => tab.getAttribute("aria-label")),
  ),
});

// Waits until the device store holds a layout that check accepts.
const stored = (check: (layout: string) => boolean) =>
  Effect.gen(function* () {
    const store = yield* KeyValueStore.KeyValueStore;
    yield* Effect.andThen(Effect.yieldNow, store.get(layoutKey)).pipe(
      Effect.repeat({ until: (json) => json !== undefined && check(json), times: 1_000 }),
    );
  });

const deviceStore = LayoutStore.layer(home).pipe(Layer.provideMerge(KeyValueStore.layerMemory));

const emptyDock =
  '{"grid":{"root":{"type":"branch","data":[{"type":"leaf","data":{"views":[],"id":"1"},"size":100}],"size":100},"width":100,"height":100,"orientation":"HORIZONTAL"},"panels":{},"activeGroup":"1"}';

// Not JSON, a current Space that is not among the Spaces, and a Space dockview cannot lay out.
const unreadables = [
  "{",
  `{"current":"space-9","spaces":[{"id":"space-1","title":"Space 2","dock":${emptyDock},"recent":[]}]}`,
  '{"current":"space-1","spaces":[{"id":"space-1","title":"Space 2","dock":{"grid":{},"panels":{}},"recent":[]}]}',
];

describe("the window's layout", () => {
  it.effect(
    "starts on one Space holding one empty Panel, saves each change, and shows what it saved when it starts again",
    () =>
      Effect.gen(function* () {
        const first = yield* show;
        expect(shownIn(first.container)).toStrictEqual({ spaces: ["Space 1 *"], panels: [[]] });
        yield* Queue.offer(first.requests, {
          feature: "acme/todo/list",
          props: {},
          where: "tab",
          caller: null,
        });
        yield* settled(() => shownIn(first.container).panels[0]?.length === 1);
        yield* Queue.offer(first.requests, {
          feature: "acme/todo/item",
          props: { id: "1" },
          where: "space",
          caller: null,
        });
        yield* settled(() => shownIn(first.container).spaces.length === 2);
        const before = shownIn(first.container);
        expect(before).toStrictEqual({
          spaces: ["Space 1", "Space 2 *"],
          panels: [["acme/todo/item"]],
        });
        yield* stored((json) => json.includes("Space 2") && json.includes("acme/todo/item"));
        yield* first.close;

        const second = yield* show;
        expect(shownIn(second.container)).toStrictEqual(before);
        yield* Queue.offer(second.requests, {
          feature: "acme/todo/item",
          props: { id: "2" },
          where: "tab",
          caller: null,
        });
        yield* Queue.offer(second.requests, {
          feature: "acme/todo/item",
          props: { id: "3" },
          where: "tab",
          caller: null,
        });
        yield* settled(() => shownIn(second.container).panels[0]?.length === 3);
        expect(shownIn(second.container).panels).toStrictEqual([
          ["acme/todo/item", "acme/todo/item", "acme/todo/item"],
        ]);
        expect(document.querySelectorAll(".pico-tab").length).toBe(4);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "starts on one Space holding one empty Panel when the stored layout cannot be read",
    () =>
      Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore;
        for (const unreadable of unreadables) {
          yield* store.set(layoutKey, unreadable);
          const { container, close } = yield* show;
          expect(shownIn(container)).toStrictEqual({ spaces: ["Space 1 *"], panels: [[]] });
          yield* close;
        }
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "opens from a Panel's + menu, opened before the plugins arrive, a Feature with the props its schema decodes from none, as the tab Layout.open opens with those props, and offers no Feature whose props need a field",
    () =>
      Effect.gen(function* () {
        // happy-dom has no popover; the menu only needs the calls to exist.
        HTMLElement.prototype.showPopover = () => {};
        HTMLElement.prototype.hidePopover = () => {};
        const { container, requests } = yield* show;
        const menuItems = () => [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')];
        container.querySelector<HTMLElement>('[aria-label="Open a tab"]')?.click();
        yield* settled(() => menuItems().length > 0);
        const items = menuItems();
        expect(items.map((item) => item.textContent)).toStrictEqual([
          "acme/todo/list",
          "acme/greet/hello",
        ]);
        items[1]?.click();
        yield* settled(() => document.body.textContent?.includes("Hello anonymous") === true);
        expect(shownIn(container).panels).toStrictEqual([["acme/greet/hello"]]);
        yield* Queue.offer(
          requests,
          requestOf(Layout.open(Greeting, { name: "anonymous", times: 1 })),
        );
        yield* Queue.offer(requests, requestOf(Layout.open(Greeting, { name: "Ada", times: 1 })));
        yield* settled(() => document.body.textContent?.includes("Hello Ada") === true);
        expect(shownIn(container).panels).toStrictEqual([["acme/greet/hello", "acme/greet/hello"]]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "keeps keyboard focus on the + menu entry it was on when the plugin list changes, or on the first entry once that one is gone",
    () =>
      Effect.gen(function* () {
        HTMLElement.prototype.showPopover = () => {};
        HTMLElement.prototype.hidePopover = () => {};
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        const [todoPlugin] = plugins;
        yield* Queue.offer(lists, plugins);
        const menuItems = () => [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')];
        container.querySelector<HTMLElement>('[aria-label="Open a tab"]')?.click();
        yield* settled(() => menuItems().length === 2);
        const before = menuItems();
        before[1]?.focus();

        yield* Queue.offer(lists, plugins);
        yield* settled(() => menuItems()[1] !== before[1]);
        expect(document.activeElement?.textContent).toBe("acme/greet/hello");

        yield* Queue.offer(lists, todoPlugin === undefined ? [] : [todoPlugin]);
        yield* settled(() => menuItems().length === 1);
        expect(document.activeElement?.textContent).toBe("acme/todo/list");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "keeps keyboard focus in the Space strip on the control that was used, or on the current Space once the focused one is closed",
    () =>
      Effect.gen(function* () {
        const { container } = yield* show;
        const control = (label: string) =>
          [...container.querySelectorAll<HTMLElement>('[aria-label="Spaces"] button')].find(
            (button) => (button.getAttribute("aria-label") ?? button.textContent) === label,
          );
        const press = (label: string) => {
          control(label)?.focus();
          control(label)?.click();
        };
        const focused = () =>
          document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;

        press("New Space");
        yield* settled(() => shownIn(container).spaces.length === 2);
        expect(focused()).toBe("New Space");

        press("Space 1");
        yield* settled(() => shownIn(container).spaces[0] === "Space 1 *");
        expect(focused()).toBe("Space 1");

        press("Close Space 1");
        yield* settled(() => shownIn(container).spaces.length === 1);
        expect(shownIn(container).spaces).toStrictEqual(["Space 2 *"]);
        expect(focused()).toBe("Space 2");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
