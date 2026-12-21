import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import { type Plugin, Plugins } from "./service/plugins.ts";
import { FeatureRoot } from "./view/feature-root.ts";
import { Problem } from "./view/problem.ts";

// A Feature to show in a root of its own, by name, with props a plugin's code did not check.
export interface Root {
  readonly feature: string;
  readonly props: unknown;
}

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

const implementationOf = (plugins: ReadonlyArray<Plugin>, feature: string) => {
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

const acceptsNoProps = (tab: Feature.Any) =>
  Option.isSome(Schema.decodeUnknownOption(tab.props)({}));

const planRoot = (plugins: ReadonlyArray<Plugin>, root: Root): Effect.Effect<Plan> => {
  const found = implementationOf(plugins, root.feature);
  const props = JSON.stringify(root.props);
  if (found === undefined)
    return Effect.succeed({
      _tag: "Problem",
      key: `${root.feature} ${props} missing`,
      text: `no plugin provides ${root.feature}`,
    });
  return Schema.decodeUnknownEffect(found.implementation.component.props)(root.props).pipe(
    Effect.match({
      onFailure: (error): Plan => ({
        _tag: "Problem",
        key: `${found.plugin.plugin} ${found.plugin.sha256} ${root.feature} ${props}`,
        text: `invalid props for ${root.feature}: ${oneLine(error)}`,
      }),
      onSuccess: (decoded): Plan => ({
        _tag: "Show",
        key: `${found.plugin.plugin} ${found.plugin.sha256} ${root.feature} ${props}`,
        feature: root.feature,
        context: found.plugin.context,
        hold: found.plugin.hold,
        props: decoded,
      }),
    }),
  );
};

// The roots the window shows: for each plugin in list order, each Feature it lists in its tabs that
// takes no props, or why it shows none; then each of extra, with its props decoded by the
// Feature's schema. A root keeps its key while the plugin that provides its Feature keeps its sha256.
export const planOf = (plugins: ReadonlyArray<Plugin>, extra: ReadonlyArray<Root>) =>
  Effect.gen(function* () {
    const planned = yield* Effect.forEach(
      [
        ...plugins.flatMap((plugin): ReadonlyArray<Root | Plan> =>
          plugin._tag === "Broken"
            ? [{ _tag: "Problem", key: `${plugin.plugin} ${plugin.sha256}`, text: plugin.problem }]
            : plugin.tabs
                .filter(acceptsNoProps)
                .map((tab) => ({ feature: tab[Feature.TypeId].name, props: {} })),
        ),
        ...extra,
      ],
      (root) => ("_tag" in root ? Effect.succeed(root) : planRoot(plugins, root)),
    );
    const seen = new Map<string, number>();
    return planned.map((plan): Plan => {
      const n = (seen.get(plan.key) ?? 0) + 1;
      seen.set(plan.key, n);
      return { ...plan, key: `${plan.key} #${n}` };
    });
  });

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
      }).pipe(Effect.provideContext(plan.context));

// Shows each planned root in an element of its own under container, in plan order, and on each
// change of the plugins keeps the roots whose key is unchanged, so they keep their state. A root
// holds its plugin's layer while it is shown, and is not shown once that plugin has left the list.
export const showRoots = (container: HTMLElement, extra: ReadonlyArray<Root>) =>
  Effect.gen(function* () {
    const plugins = yield* Plugins;
    const shown = new Map<
      string,
      { readonly element: HTMLElement; readonly scope: Scope.Closeable }
    >();
    const outer = yield* Effect.scope;
    let next = 0;
    yield* plugins.plugins.pipe(
      Stream.runForEach((list) =>
        Effect.gen(function* () {
          const plans = yield* planOf(list, extra);
          for (const [key, root] of shown)
            if (!plans.some((plan) => plan.key === key)) {
              shown.delete(key);
              root.element.remove();
              yield* Scope.close(root.scope, Exit.void);
            }
          for (const plan of plans) {
            const existing = shown.get(plan.key);
            if (existing !== undefined) {
              container.append(existing.element);
              continue;
            }
            const scope = yield* Scope.fork(outer, "sequential");
            const held = plan._tag === "Show" ? yield* Scope.provide(plan.hold, scope) : true;
            if (!held) {
              yield* Scope.close(scope, Exit.void);
              continue;
            }
            const element = document.createElement("div");
            container.append(element);
            next += 1;
            yield* mounted(plan, element, `root-${next}`).pipe(Scope.provide(scope));
            shown.set(plan.key, { element, scope });
          }
        }),
      ),
      Effect.forkScoped,
    );
  });
