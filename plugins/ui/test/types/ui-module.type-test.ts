// Compiled by `bun run typecheck` and never run.
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { Daemon, Layout, type UiModule } from "@usepico/ui/client";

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

const needsDaemon = Layer.effectDiscard(Daemon.useSync(() => undefined));
const needsLayout = Layer.effectDiscard(Layout.useSync(() => undefined));
const needsClock = Layer.effectDiscard(Clock.useSync(() => undefined));

export const accepted: UiModule = { layer: Layer.mergeAll(needsDaemon, needsLayout), tabs: [] };
// @effect-diagnostics missingLayerContext:off
// @ts-expect-error a layer that needs a service besides Daemon and Layout
export const needsMore: UiModule = { layer: needsClock, tabs: [] };
// @effect-diagnostics missingLayerContext:error
// @ts-expect-error tabs that are not Features
export const notFeatures: UiModule = { layer: Layer.empty, tabs: ["acme/todo/list"] };

export const menuTabs: UiModule = { layer: Layer.empty, tabs: [List, Search] };
// @ts-expect-error a tab whose props need an id, which the + menu cannot give
export const itemTab: UiModule = { layer: Layer.empty, tabs: [Item] };

export const opensItem = Layout.open(Item, { id: "1" }, { where: "beside" });
// @ts-expect-error props without the id the Feature's schema needs
export const missingId = Layout.open(Item, {});
// @ts-expect-error a place to open that is not tab, beside, replace or space
export const nowhere = Layout.open(Item, { id: "1" }, { where: "window" });
