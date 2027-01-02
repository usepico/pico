// Shows the window's Spaces in a happy-dom document, over the todo fixture and a plugin with a greeting, and
// reads what a person sees of them.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import * as Feature from "effect/ui/Feature";
import * as Query from "effect/ui/Query";
import * as Html from "effect/ui/html/Html";
import * as TodoUi from "@acme/todo/ui";
import { Daemon, type Drafts, NewTabRequests, type ShownTabs, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs, noEntries, withLines } from "@usepico/ui/testing";
import { LayoutStore } from "@usepico/ui-desktop/front-end";
import { showLayout } from "@usepico/ui-desktop/layout";
import {
  LayoutLive,
  makeNewTabListeners,
  NewTabListeners,
  type OpenRequest,
  type Plugin,
  Plugins,
  type ReadyPreset,
  ShellCommands,
  ShellOpeners,
  shownTabs,
} from "@usepico/ui-page/front-end";

const home = { _tag: "Home", serverDir: "/home/a/server" } as const;
export const layoutKey = `${home.serverDir}/pico/ui/layout`;

// The todo fixture's ui module as a loaded Plugin, over a Daemon that never answers.
const todo = Effect.map(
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
          LayoutLive(Effect.runSync(Queue.unbounded<OpenRequest>())),
          Layer.succeed(Daemon, {
            call: () => Effect.never,
            subscribe: () => Stream.never,
          } as never),
        ).pipe(withLines),
      ),
    ),
  ),
  (context): Plugin => ({
    _tag: "Loaded",
    plugin: "acme/todo",
    id: "a".repeat(64),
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
    hold: Effect.succeed(true),
  }),
);

// Its props decode from {} to defaults, and encode a number as a string.
export class Greeting extends Feature.Service<Greeting>()("acme/greet/hello", {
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
  view: (h) =>
    h.div(
      h.p(`Hello ${h.props.name}`),
      h.input.attrs({ "aria-label": "Greeting", "data-autofocus": "" }),
      h.props.times > 1 && h.input.attrs({ "aria-label": "Subject" }),
      h.props.times > 1 &&
        h.div
          .attrs({ "aria-label": "Notes", contenteditable: "true" })
          .children(
            h.p("first line"),
            h.props.times > 2
              ? h.p(
                  "second ",
                  h.span.attrs({ contenteditable: "false" }).children("@a-long-chip"),
                  " line",
                )
              : h.p("second line"),
          ),
    ),
});

const greeting = Effect.map(Layer.build(Greeting.toLayer(Hello)), (context): Plugin => ({
  _tag: "Loaded",
  plugin: "acme/greet",
  id: "b".repeat(64),
  context,
  replaces: Context.empty(),
  tabs: [Greeting, Letter],
  openers: Stream.empty,
  sidebars: [Greeting, Letter],
  titles: [],
  marks: [],
  hooks: [],
  commands: [],
  presets: [],
  bar: [],
  stylesheet: "",
  hold: Effect.succeed(true),
}));

// Shows the window's layout in a fresh document until the returned close, over the device store of
// the caller's context, carrying out the requests offered to the returned requests.
export const showWith = (
  lists: (plugins: ReadonlyArray<Plugin>) => Stream.Stream<ReadonlyArray<Plugin>>,
  drafts: Layer.Layer<Drafts> = memoryDrafts(),
) =>
  Effect.gen(function* () {
    const requests = yield* Queue.unbounded<OpenRequest>();
    const shell = yield* SubscriptionRef.make<ReadonlyArray<UiPlugin.Ready>>([]);
    const shellOpeners = yield* SubscriptionRef.make<ReadonlyArray<UiPlugin.ReadyOpener>>([]);
    const own = yield* Effect.context();
    const listeners = makeNewTabListeners();
    const plugins = [yield* todo, yield* greeting];
    const scope = yield* Scope.make();
    yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));
    document.body.replaceChildren();
    const container = document.createElement("div");
    document.body.append(container);
    const tabs = yield* shownTabs;
    const told: Array<ShownTabs> = [];
    yield* Stream.runForEach(Stream.fromPubSub(tabs), (each) =>
      Effect.sync(() => told.push(each)),
    ).pipe(Effect.forkScoped);
    yield* showLayout(container, requests, tabs, document.createElement("div")).pipe(
      Effect.provideService(
        Plugins,
        Plugins.of({
          plugins: lists(plugins),
          settled: Effect.void,
        }),
      ),
      Effect.provideService(ShellCommands, shell),
      Effect.provideService(ShellOpeners, shellOpeners),
      Effect.provideService(NewTabListeners, { send: listeners.send }),
      Effect.provideService(NewTabRequests, listeners.listen),
      Effect.provide(drafts),
      Scope.provide(scope),
    );
    // Runs a command the shell offers, as the key bound to it does, and answers whether it offers one.
    const run = (id: string) => {
      const command = Effect.runSyncWith(own)(SubscriptionRef.get(shell)).find(
        (each) => each.id === id,
      );
      if (command !== undefined) Effect.runSyncWith(own)(command.run);
      return command !== undefined;
    };
    // The same for a command that waits, such as the one that asks the main process to close the window.
    const runAsync = (id: string) => {
      const command = Effect.runSyncWith(own)(SubscriptionRef.get(shell)).find(
        (each) => each.id === id,
      );
      return command === undefined ? Promise.resolve() : Effect.runPromiseWith(own)(command.run);
    };
    return {
      container,
      requests,
      plugins,
      tabs,
      told,
      run,
      runAsync,
      // What a component listens for new-tab requests with, as the window gives it.
      listen: listeners.listen,
      // The openers the shell hands to the plugins, ready to run for a Panel.
      openers: SubscriptionRef.get(shellOpeners),
      close: Scope.close(scope, Exit.void),
    };
  });

// A preset the first plugin of a list offers, by its id under acme/todo, with no sidebar, one Panel and no tabs.
export const aPreset = (id: string, own: Partial<ReadyPreset> = {}): ReadyPreset => ({
  plugin: "acme/todo",
  id: `acme/todo/${id}`,
  label: id,
  note: undefined,
  sidebar: null,
  panels: { panel: "main" },
  tabs: Effect.succeed({}),
  ...own,
});

// The plugins with these presets and hook handlers added to the first one.
export const offering = (
  presets: ReadonlyArray<ReadyPreset>,
  hooks: UiPlugin.Handlers = [],
  plugins: ReadonlyArray<Plugin>,
  openers: Stream.Stream<ReadonlyArray<UiPlugin.Opener>> = Stream.empty,
): ReadonlyArray<Plugin> =>
  plugins.map((plugin, at) =>
    at === 0 && plugin._tag === "Loaded" ? { ...plugin, presets, hooks, openers } : plugin,
  );

export const show = showWith((plugins) => Stream.make(plugins));

export const settled = (check: () => boolean) =>
  Effect.yieldNow.pipe(Effect.repeat({ until: check, times: 1_000 }));

// Each Space's title, the current one marked, and each Panel of the current Space as its tabs.
export const shownIn = (container: HTMLElement) => ({
  spaces: [...container.querySelectorAll(".pico-space-title")].map(
    (title) => `${title.textContent}${title.getAttribute("aria-pressed") === "true" ? " *" : ""}`,
  ),
  panels: [
    ...container.querySelectorAll(
      ".pico-space-dock:not([hidden]) .dv-groupview:not(.dv-edge-group)",
    ),
  ].map((group) =>
    [...group.querySelectorAll(".dv-tab")].map((tab) => tab.getAttribute("aria-label")),
  ),
});

// The entries of the menu shown last, a checked one marked.
export const entriesIn = (container: HTMLElement) =>
  [...container.querySelectorAll('[role="menu"] button')].map(
    (item) => `${item.textContent}${item.getAttribute("aria-checked") === "true" ? " *" : ""}`,
  );

export const pick = (container: HTMLElement, label: string) =>
  [...container.querySelectorAll<HTMLElement>('[role="menu"] button')]
    .find((item) => item.textContent === label)
    ?.click();

export const [todoList, hello] = ["acme/todo/list", "acme/greet/hello"];

// Waits until the device store holds a layout that check accepts.
export const stored = (check: (layout: string) => boolean) =>
  Effect.gen(function* () {
    const store = yield* KeyValueStore.KeyValueStore;
    yield* Effect.andThen(Effect.yieldNow, store.get(layoutKey)).pipe(
      Effect.repeat({ until: (json) => json !== undefined && check(json), times: 1_000 }),
    );
  });

export const deviceStore = LayoutStore.layer(home).pipe(
  Layer.provideMerge(KeyValueStore.layerMemory),
);

// happy-dom has no popover: the calls keep which elements are open, which :popover-open reads.
const open = new WeakSet<Element>();
HTMLElement.prototype.showPopover = function () {
  open.add(this);
};
HTMLElement.prototype.hidePopover = function () {
  open.delete(this);
};
const matches: unknown = Reflect.get(Element.prototype, "matches");
Element.prototype.matches = function (this: Element, selector: string) {
  return selector === ":popover-open"
    ? open.has(this)
    : Reflect.apply(matches as Element["matches"], this, [selector]);
} as Element["matches"];
Object.assign(navigator, { userActivation: { isActive: false } });

export const activation = (isActive: boolean) =>
  Object.assign(navigator, { userActivation: { isActive } });
export const elsewhere = (tag: "button" | "textarea") => {
  const element = document.createElement(tag);
  element.textContent = "elsewhere";
  document.body.append(element);
  element.focus();
  return element;
};
export const focused = () => document.activeElement?.getAttribute("aria-label");
// The time in which the window looks for a field, on the test clock.
export const looked = Effect.andThen(Effect.yieldNow, TestClock.adjust("20 millis")).pipe(
  Effect.repeat({ times: 100 }),
);
