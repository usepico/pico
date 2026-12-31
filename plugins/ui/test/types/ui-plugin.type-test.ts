// Compiled by `bun run typecheck` and never run.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import * as Html from "effect/ui/html/Html";
import {
  Daemon,
  type DaemonFailed,
  FolderDialog,
  Layout,
  PanelId,
  type ShownTabs,
  UiHook,
  UiPlugin,
} from "@usepico/ui/client";

class Clock extends Context.Service<Clock, { readonly now: number }>()("test/Clock") {}

class Item extends Feature.Service<Item>()("acme/todo/item", {
  props: Schema.Struct({ id: Schema.String }),
}) {}

class List extends Feature.Service<List>()("acme/todo/list", {
  props: Schema.Struct({}),
}) {}

class Search extends Feature.Service<Search>()("acme/todo/search", {
  props: Schema.Struct({ query: Schema.optional(Schema.String) }),
}) {}

declare const item: Layer.Layer<Item, never, Daemon>;
declare const list: Layer.Layer<List, never, Layout>;
declare const search: Layer.Layer<Search>;
const needsClock = Layer.effectDiscard(Clock.useSync(() => undefined));

const TodoUi = UiPlugin.api("acme/todo", {
  features: [Item, List, Search],
  hooks: {
    items: UiHook.define({
      description: "The todos a list shows.",
      value: Schema.Array(Schema.String),
      onFailure: "skip",
    }),
  },
});

export const accepted = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  tabs: [List, Search],
  sidebars: [List, Search],
  hooks: [TodoUi.hooks.items.on("filter", (items) => items.filter((text) => text !== ""))],
});

export const titled = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  titles: [
    UiPlugin.title(List, "Todos"),
    UiPlugin.title(Item, ({ id }) => Stream.make(id.toUpperCase())),
    UiPlugin.title(Search, () => Stream.make("Search")),
  ],
  marks: [UiPlugin.mark(Item, ({ id }) => Stream.make(id === "" ? null : "unsaved"))],
});

export const wrongTitleProps = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  // @ts-expect-error a title made of a prop the Feature does not take
  titles: [UiPlugin.title(Item, ({ name }) => Stream.make(name))],
});

export const wrongMarkProps = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  // @ts-expect-error a mark made of a prop the Feature does not take
  marks: [UiPlugin.mark(Item, ({ name }) => Stream.make(name === "" ? null : "unsaved"))],
});

export const wrongMarkValue = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  // @ts-expect-error a mark other than "unsaved"
  marks: [UiPlugin.mark(Item, () => Stream.make("running"))],
});

export const commanded = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  commands: [
    { id: "acme/todo/open", label: "Open", run: Effect.succeed(null) },
    {
      id: "acme/todo/add",
      label: "Add",
      run: Effect.fail(new UiPlugin.CommandFailed({ message: "No list is open." })),
    },
  ],
  bar: [Search],
});

export const focused: UiPlugin.Opened = {
  feature: "acme/todo/list",
  props: {},
  where: "tab",
  focus: true,
};

export const placed: UiPlugin.Opened = {
  feature: "acme/todo/list",
  props: {},
  where: "reveal",
  at: { row: 3 },
};

export const notFocused: UiPlugin.Opened = {
  feature: "acme/todo/list",
  props: {},
  where: "tab",
  // @ts-expect-error focus is true or absent
  focus: false,
};

export const noFeatures = UiPlugin.define(UiPlugin.api("acme/notes", {}), {
  hooks: [TodoUi.hooks.items.on("extend", (items) => [...items, "note"])],
});

class Board extends Feature.Service<Board>()("acme/board/board", {
  props: Schema.Struct({}),
}) {}

export const titlesAnotherPlugins = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  // @ts-expect-error a title for another plugin's Feature
  titles: [UiPlugin.title(Board, "Board")],
});

type FailsWithText = Effect.Effect<never, string>;
export const commandFailsOnlyWithCommandFailed: FailsWithText extends UiPlugin.Command["run"]
  ? true
  : false = false;

export const commandOpening = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  commands: [
    {
      id: "acme/todo/open",
      label: "Open",
      run: Effect.succeed({ feature: "acme/todo/list", props: {}, where: "tab" as const }),
    },
  ],
});

// @ts-expect-error contributions without their commands
export const contributionsWithoutCommands: UiPlugin.Contributions = {
  handlers: [],
  sidebars: [],
  tabs: [],
};

export const commandOfAnotherPlugin = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  // @ts-expect-error a command named under another plugin
  commands: [{ id: "acme/board/open", label: "Open", run: Effect.succeed(null) }],
});

export const marksAnotherPlugins = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  // @ts-expect-error a mark for another plugin's Feature
  marks: [UiPlugin.mark(Board, () => Stream.make("unsaved"))],
});

const BoardView = Html.component({
  name: "Board",
  props: Board.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.div.children(List.render(h, { props: {}, fallback: () => h.p("…") })),
});

export const rendersAnotherPlugins = UiPlugin.define(
  UiPlugin.api("acme/board", { features: [Board] }),
  { features: Board.toLayer(BoardView) },
);

export const rendersAnotherPluginsUnlisted = UiPlugin.define(UiPlugin.api("acme/board", {}), {
  features: Board.toLayer(BoardView),
});

export const missingFeature = UiPlugin.define(TodoUi, {
  // @ts-expect-error features that leave out one of the api's Features
  features: Layer.mergeAll(item, list),
});

export const needsMore = UiPlugin.define(TodoUi, {
  // @effect-diagnostics missingLayerContext:off
  // @ts-expect-error features that need a service the window does not give
  features: Layer.mergeAll(item, list, search, needsClock),
  // @effect-diagnostics missingLayerContext:error
});

// @ts-expect-error a handler that answers a number for a list of todos
export const wrongValue = TodoUi.hooks.items.on("filter", (items) => items.length);

export const misspelled = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  // @ts-expect-error hook, a key UiPlugin.define does not take
  hook: [],
});

export const itemTab = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  // @ts-expect-error a tab whose props need an id, which the + menu cannot give
  tabs: [Item],
});

export const notFeatures = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  // @ts-expect-error tabs that are not Features
  tabs: ["acme/todo/list"],
});

export const itemSidebar = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  // @ts-expect-error a sidebar whose props need an id, which its menu cannot give
  sidebars: [Item],
});

export const notSidebars = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  // @ts-expect-error sidebars that are not Features
  sidebars: ["acme/todo/list"],
});

export const opensItem = Layout.open(Item, { id: "1" }, { where: "beside" });
// @ts-expect-error props without the id the Feature's schema needs
export const missingId = Layout.open(Item, {});
// @ts-expect-error a place to open that is not tab, beside, replace, reuse or space
export const nowhere = Layout.open(Item, { id: "1" }, { where: "window" });

// @ts-expect-error an api that lists a Feature named under another plugin
export const listsAnotherPlugins = UiPlugin.api("acme/board", { features: [Item] });

const OriginalItem = UiPlugin.original(Item);
const FancyItem = Html.component({
  name: "FancyItem",
  props: Item.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.div.children(
      h.p("fancy"),
      OriginalItem.render(h, { props: h.props, fallback: () => h.p("…") }),
    ),
});

export const replacesItem = UiPlugin.define(UiPlugin.api("acme/fancy", {}), {
  replaces: Item.toLayer(FancyItem),
});

export const replacesWithOtherProps = UiPlugin.define(UiPlugin.api("acme/fancy", {}), {
  // @ts-expect-error a replacement whose component takes other props than the Feature's
  replaces: Item.toLayer(BoardView),
});

export const replacesNeedingMore = UiPlugin.define(UiPlugin.api("acme/fancy", {}), {
  // @effect-diagnostics missingLayerContext:off
  // @ts-expect-error a replacement that needs a service the window does not give
  replaces: Layer.mergeAll(Item.toLayer(FancyItem), needsClock),
  // @effect-diagnostics missingLayerContext:error
});

class Foo extends Feature.Service<Foo>()("acme/nested/foo", { props: Schema.Struct({}) }) {}
class FooOriginal extends Feature.Service<FooOriginal>()("acme/nested/foo/original", {
  props: Schema.Struct({}),
}) {}
// @ts-expect-error an api that lists a Feature named with the /original suffix the window keeps
export const listsOriginal = UiPlugin.api("acme/nested", { features: [Foo, FooOriginal] });
export const listsFoo = UiPlugin.api("acme/nested", { features: [Foo] });
export const fooNames: "acme/nested" = listsFoo.name;

export const refused: DaemonFailed = { _tag: "Failed", message: "the disk is full" };

// @ts-expect-error a folder asked for without a look whether the shell has a dialog
export const chosen = Effect.flatMap(FolderDialog, (dialog) => dialog.choose);

// @ts-expect-error shown tabs without the sidebar
export const withoutSidebar: ShownTabs = { near: [], others: [], panel: [] };

export const tabsOfLoaded: UiPlugin.Contributions["tabs"] = [
  { feature: "acme/todo/list", props: {}, title: "Todos" },
  // @ts-expect-error a tab the window lists needs its title
  { feature: "acme/todo/list", props: {} },
];

export const intoAPanel: UiPlugin.Opened = {
  feature: "acme/todo/item",
  props: {},
  where: "tab",
  into: PanelId.make("space-1/2"),
};
export const intoAString: UiPlugin.Opened = {
  feature: "acme/todo/item",
  props: {},
  where: "tab",
  // @ts-expect-error a Panel named by any string
  into: "space-1/2",
};

const handlers = [TodoUi.hooks.items.on("filter", (items) => items.filter((text) => text !== ""))];

export const arrayHooks = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  hooks: handlers,
});
export const arrayStaysAnArray: ReadonlyArray<UiHook.Handler> = arrayHooks.hooks;

export const omittedHooks = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
});
export const omittedStaysAnArray: ReadonlyArray<UiHook.Handler> = omittedHooks.hooks;

export const streamedHooks = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  hooks: Stream.unwrap(Effect.map(Daemon, () => Stream.make(handlers, []))),
});
// @ts-expect-error a plugin whose hooks are a stream has no array to read
export const streamIsNotAnArray: ReadonlyArray<UiHook.Handler> = streamedHooks.hooks;

export const streamedWithTheWindowsServices = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  hooks: Stream.unwrap(Effect.map(Layout, () => Stream.make(handlers))),
});

export const streamedHooksThatFail = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  // @ts-expect-error a stream of handlers that can fail
  hooks: Stream.fail("gone"),
});

export const streamedHooksNeedingMore = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  // @ts-expect-error a stream of handlers that needs a service the window does not give
  hooks: Stream.unwrap(Effect.map(Clock, () => Stream.make(handlers))),
});

export const streamedWrongHandler = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  // @ts-expect-error a stream of lists that hold something other than handlers
  hooks: Stream.make([1]),
});

export const arrayWrongHandler = UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(item, list, search),
  // @ts-expect-error a list that holds something other than handlers
  hooks: [1],
});
