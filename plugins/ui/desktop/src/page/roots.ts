import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Feature from "effect/ui/Feature";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import { CallerTab } from "./service/layout.ts";
import type { Tab } from "./service/layout-store.ts";
import type { Plugin, TabFeature } from "./service/plugins.ts";
import { FeatureRoot } from "./view/feature-root.ts";
import { Problem } from "./view/problem.ts";

export type Plan =
  | {
      readonly _tag: "Show";
      readonly key: string;
      readonly feature: string;
      readonly context: Context.Context<never>;
      readonly hold: Effect.Effect<boolean, never, Scope.Scope>;
      readonly props: unknown;
    }
  | { readonly _tag: "Problem"; readonly key: string; readonly text: string };

const oneLine = (error: { readonly message: string }) =>
  error.message.replaceAll(/\s*\n\s*/gu, " ");

export const implementationOf = (plugins: ReadonlyArray<Plugin>, feature: string) => {
  for (const plugin of plugins)
    if (plugin._tag === "Loaded") {
      const found = Context.getOption(
        plugin.context,
        Context.Service<Feature.Implementation<unknown, unknown>>(`feature/${feature}`),
      );
      if (Option.isSome(found)) return { plugin, implementation: found.value };
    }
  return undefined;
};

export const acceptsNoProps = (tab: TabFeature) =>
  Option.isSome(Schema.decodeUnknownOption(tab.props)({}));

// What a tab shows: its Feature with props decoded by the implementation's schema, or why it
// cannot. The key stays the same while the plugin that provides the Feature keeps its sha256.
export const planRoot = (plugins: ReadonlyArray<Plugin>, tab: Tab): Effect.Effect<Plan> => {
  const found = implementationOf(plugins, tab.feature);
  const props = JSON.stringify(tab.props);
  if (found === undefined)
    return Effect.succeed({
      _tag: "Problem",
      key: `${tab.feature} ${props} missing`,
      text: `no plugin provides ${tab.feature}`,
    });
  return Schema.decodeUnknownEffect(found.implementation.component.props)(tab.props).pipe(
    Effect.match({
      onFailure: (error): Plan => ({
        _tag: "Problem",
        key: `${found.plugin.plugin} ${found.plugin.sha256} ${tab.feature} ${props}`,
        text: `invalid props for ${tab.feature}: ${oneLine(error)}`,
      }),
      onSuccess: (decoded): Plan => ({
        _tag: "Show",
        key: `${found.plugin.plugin} ${found.plugin.sha256} ${tab.feature} ${props}`,
        feature: tab.feature,
        context: found.plugin.context,
        hold: found.plugin.hold,
        props: decoded,
      }),
    }),
  );
};

const mounted = (
  plan: Plan,
  element: HTMLElement,
  id: string,
): Effect.Effect<unknown, never, Scope.Scope> =>
  plan._tag === "Problem"
    ? BrowserHost.mountEffect(Problem, { text: plan.text }, element, { head: false, key: id })
    : BrowserHost.mountEffect(FeatureRoot, { feature: plan.feature, props: plan.props }, element, {
        head: false,
        key: id,
      }).pipe(Effect.provideContext(Context.add(plan.context, CallerTab, id)));

interface Shown {
  readonly element: HTMLElement;
  tab: Tab | undefined;
  root: { readonly key: string; readonly scope: Scope.Closeable } | undefined;
}

// The content of every tab, each a root of its own in an element that stays the tab's for as long as
// the tab exists, wherever the layout moves it. A root keeps its state while its plan keeps its
// key, and holds its plugin's layer while it shows the plugin's Feature.
export const makeTabRoots = Effect.gen(function* () {
  const outer = yield* Effect.scope;
  const lock = yield* Semaphore.make(1);
  const shown = new Map<string, Shown>();
  let plugins: ReadonlyArray<Plugin> | undefined;

  const unmount = (entry: Shown) =>
    Effect.suspend(() => {
      const root = entry.root;
      entry.root = undefined;
      return root === undefined ? Effect.void : Scope.close(root.scope, Exit.void);
    });

  const replan = (id: string, entry: Shown) =>
    Effect.gen(function* () {
      if (plugins === undefined || entry.tab === undefined) return;
      const plan = yield* planRoot(plugins, entry.tab);
      if (entry.root?.key === plan.key) return;
      yield* unmount(entry);
      const scope = yield* Scope.fork(outer, "sequential");
      const held = plan._tag === "Show" ? yield* Scope.provide(plan.hold, scope) : true;
      if (!held) return yield* Scope.close(scope, Exit.void);
      yield* mounted(plan, entry.element, id).pipe(Scope.provide(scope));
      entry.root = { key: plan.key, scope };
    });

  return {
    elementOf: (id: string) => {
      const entry = shown.get(id);
      if (entry !== undefined) return entry.element;
      const element = document.createElement("div");
      element.className = "pico-tab";
      element.dataset["tab"] = id;
      shown.set(id, { element, tab: undefined, root: undefined });
      return element;
    },
    show: (id: string, tab: Tab) =>
      lock.withPermits(1)(
        Effect.suspend(() => {
          const entry = shown.get(id);
          if (entry === undefined) return Effect.void;
          entry.tab = tab;
          return replan(id, entry);
        }),
      ),
    showPlugins: (list: ReadonlyArray<Plugin>) =>
      lock.withPermits(1)(
        Effect.suspend(() => {
          plugins = list;
          return Effect.forEach(shown, ([id, entry]) => replan(id, entry), { discard: true });
        }),
      ),
    keepOnly: (live: (id: string) => boolean) =>
      lock.withPermits(1)(
        Effect.suspend(() =>
          Effect.forEach(
            [...shown].filter(([id]) => !live(id)),
            ([id, entry]) =>
              Effect.andThen(
                Effect.sync(() => {
                  shown.delete(id);
                  entry.element.remove();
                }),
                unmount(entry),
              ),
            { discard: true },
          ),
        ),
      ),
  };
});

export type TabRoots = Effect.Success<typeof makeTabRoots>;
