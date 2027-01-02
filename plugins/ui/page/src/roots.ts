import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Feature from "effect/ui/Feature";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import { Arrivals, arrivingAttribute, NewTabRequests, TabPlace } from "@usepico/ui/client";
import { makeArrivals } from "./service/arrivals.ts";
import { CallerTab } from "./service/layout.ts";
import { PlaceStore } from "./service/places/place-store.ts";
import { chooseFeatures } from "./service/chosen.ts";
import type { Plugin } from "./service/plugins.ts";
import { identityOf, type Tab } from "./tab.ts";
import { FeatureRoot } from "./view/feature-root.ts";
import { Problem } from "./view/problem.ts";

export type Plan =
  | {
      readonly _tag: "Show";
      readonly key: string;
      readonly mounts: string;
      readonly feature: string;
      readonly context: Context.Context<never>;
      readonly hold: Effect.Effect<boolean, never, Scope.Scope>;
      readonly props: unknown;
    }
  | { readonly _tag: "Problem"; readonly key: string; readonly text: string };

const oneLine = (error: { readonly message: string }) =>
  error.message.replaceAll(/\s*\n\s*/gu, " ");

// What a tab shows: its Feature with props decoded by the implementation's schema, or why it
// cannot. A root gets every Feature the window chose, so a Feature can show any plugin's Feature. The
// key stays the same while the window chooses the same plugins with the same code, as a root's
// Feature instances keep the context they mounted with and only a new root shows another choice.
export const planRoot = (plugins: ReadonlyArray<Plugin>, tab: Tab): Effect.Effect<Plan> => {
  const chosen = [...chooseFeatures(plugins).features];
  const context = Context.makeUnsafe<never>(
    new Map(chosen.map(([name, { implementation }]) => [`feature/${name}`, implementation])),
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
  const mounts = `${chosen.map(([name, { plugin }]) => `${name} ${plugin.plugin} ${plugin.id}`).join(" ")} ${tab.feature}`;
  const key = `${mounts} ${props}`;
  const providers = [...new Set(chosen.map(([, { plugin }]) => plugin))];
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
        mounts,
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
  arrivals: ReturnType<typeof makeArrivals>,
  place: Context.Service.Shape<typeof TabPlace>,
): Effect.Effect<(next: Plan) => void, never, Scope.Scope> =>
  plan._tag === "Problem"
    ? Effect.as(
        BrowserHost.mountEffect(Problem, { text: plan.text }, element, { head: false, key: id }),
        () => {},
      )
    : Effect.contextWith((window: Context.Context<Scope.Scope>) =>
        BrowserHost.mountEffect(
          FeatureRoot,
          { feature: plan.feature, props: plan.props },
          element,
          {
            head: false,
            key: id,
          },
        ).pipe(
          Effect.map((root) => (next: Plan) => {
            if (next._tag === "Show") root.setProps({ feature: next.feature, props: next.props });
          }),
          // The rest of the window's context leads to the device database, so a plugin's components
          // get none of it.
          Effect.setContext(
            Context.pick(
              Clock.Clock,
              Scope.Scope,
            )(window).pipe(
              Context.merge(plan.context),
              Context.add(CallerTab, id),
              Context.add(Arrivals, arrivals.of(id)),
              Context.add(TabPlace, place),
              Context.add(NewTabRequests, Context.get(window, NewTabRequests)),
            ),
          ),
        ),
      );

interface Shown {
  readonly element: HTMLElement;
  tab: Tab | undefined;
  root:
    | {
        key: string;
        readonly mounts: string | undefined;
        readonly content: { current: string };
        readonly scope: Scope.Closeable;
        readonly update: (plan: Plan) => void;
      }
    | undefined;
}

// The content of every tab, each a root of its own in an element that stays the tab's for as long as
// the tab exists, wherever the layout moves it. A root keeps its state while its plan keeps its
// key, which holds the props, and holds the layers of the plugins whose Features it has while it shows
// a Feature. `follow` is `show` for a tab whose draft moved to another session: its root takes the new
// props and keeps its elements and its state.
export const makeTabRoots = Effect.gen(function* () {
  const outer = yield* Effect.scope;
  const lock = yield* Semaphore.make(1);
  const places = yield* PlaceStore;
  const shown = new Map<string, Shown>();
  const arrivals = makeArrivals((id, on) =>
    shown.get(id)?.element.toggleAttribute(arrivingAttribute, on),
  );
  let plugins: ReadonlyArray<Plugin> | undefined;

  const unmount = (entry: Shown) =>
    Effect.suspend(() => {
      const root = entry.root;
      entry.root = undefined;
      return root === undefined ? Effect.void : Scope.close(root.scope, Exit.void);
    });

  const replan = (id: string, entry: Shown, following: boolean) =>
    Effect.gen(function* () {
      if (plugins === undefined || entry.tab === undefined) return;
      const plan = yield* planRoot(plugins, entry.tab);
      if (entry.root?.key === plan.key) return;
      if (following && plan._tag === "Show" && entry.root?.mounts === plan.mounts) {
        entry.root.key = plan.key;
        entry.root.content.current = identityOf(entry.tab);
        return entry.root.update(plan);
      }
      yield* unmount(entry);
      const scope = yield* Scope.fork(outer, "sequential");
      const held = plan._tag === "Show" ? yield* Scope.provide(plan.hold, scope) : true;
      if (!held) return yield* Scope.close(scope, Exit.void);
      const content = { current: identityOf(entry.tab) };
      const place: Context.Service.Shape<typeof TabPlace> = {
        last: Effect.suspend(() => places.of(id, content.current).last),
        keep: (kept) => Effect.suspend(() => places.of(id, content.current).keep(kept)),
      };
      const update = yield* mounted(plan, entry.element, id, arrivals, place).pipe(
        Scope.provide(scope),
      );
      entry.root = {
        key: plan.key,
        mounts: plan._tag === "Show" ? plan.mounts : undefined,
        content,
        scope,
        update,
      };
    });

  const showTab = (id: string, tab: Tab, following: boolean) =>
    lock.withPermits(1)(
      Effect.suspend(() => {
        const entry = shown.get(id);
        if (entry === undefined) return Effect.void;
        entry.tab = tab;
        return replan(id, entry, following);
      }),
    );

  return {
    arrive: arrivals.give,
    elementOf: (id: string) => {
      const entry = shown.get(id);
      if (entry !== undefined) return entry.element;
      const element = document.createElement("div");
      element.className = "pico-tab";
      element.dataset["tab"] = id;
      shown.set(id, { element, tab: undefined, root: undefined });
      return element;
    },
    show: (id: string, tab: Tab) => showTab(id, tab, false),
    follow: (id: string, tab: Tab) => showTab(id, tab, true),
    showPlugins: (list: ReadonlyArray<Plugin>) =>
      lock.withPermits(1)(
        Effect.suspend(() => {
          plugins = list;
          return Effect.forEach(shown, ([id, entry]) => replan(id, entry, false), {
            discard: true,
          });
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
                  arrivals.drop(id);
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
