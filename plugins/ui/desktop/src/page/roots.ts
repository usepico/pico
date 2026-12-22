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
import { featuresOf, loadedByName, type Plugin } from "./service/plugins.ts";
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

// What a tab shows: its Feature with props decoded by the implementation's schema, or why it
// cannot. A root gets the Features of every loaded plugin, so a Feature can show any plugin's
// Feature; where two plugins provide a Feature, the first by plugin name wins. The key stays the
// same while the plugins whose Features win keep their sha256s, as a root's Feature instances keep
// the context they mounted with and only a new root shows another plugin's Feature.
export const planRoot = (plugins: ReadonlyArray<Plugin>, tab: Tab): Effect.Effect<Plan> => {
  const loaded = loadedByName(plugins).map((plugin) => ({
    ...plugin,
    features: featuresOf(plugin),
  }));
  const providers = loaded.filter(({ features }, at) =>
    Array.from(features).some(
      (feature) => !loaded.slice(0, at).some((earlier) => earlier.features.has(feature)),
    ),
  );
  const context = providers.reduceRight<Context.Context<never>>(
    (merged, plugin) => Context.merge(merged, plugin.context),
    Context.empty(),
  );
  const found = Context.getOption(
    context,
    Context.Service<Feature.Implementation<unknown, unknown>>(`feature/${tab.feature}`),
  );
  const props = JSON.stringify(tab.props);
  if (Option.isNone(found))
    return Effect.succeed({
      _tag: "Problem",
      key: `${tab.feature} ${props} missing`,
      text: `no plugin provides ${tab.feature}`,
    });
  const key = `${providers.map(({ plugin, sha256 }) => `${plugin} ${sha256}`).join(" ")} ${tab.feature} ${props}`;
  return Schema.decodeUnknownEffect(found.value.component.props)(tab.props).pipe(
    Effect.match({
      onFailure: (error): Plan => ({
        _tag: "Problem",
        key,
        text: `invalid props for ${tab.feature}: ${oneLine(error)}`,
      }),
      onSuccess: (decoded): Plan => ({
        _tag: "Show",
        key,
        feature: tab.feature,
        context,
        hold: Effect.map(
          Effect.forEach(providers, ({ hold }) => hold),
          (held) => held.every(Boolean),
        ),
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
// key, and holds the layers of the plugins whose Features it has while it shows a Feature.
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
