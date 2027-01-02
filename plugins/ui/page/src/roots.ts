import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import { Arrivals, arrivingAttribute, NewTabRequests, TabPlace } from "@usepico/ui/client";
import { makeArrivals } from "./service/arrivals.ts";
import {
  NewTabListeners,
  noRequests,
  type RootRequests,
} from "./service/contributions/new-tab-listeners.ts";
import { CallerTab } from "./service/layout.ts";
import { PlaceStore } from "./service/places/place-store.ts";
import type { Plugin } from "./service/plugins.ts";
import { planRoot, type Plan } from "./plan-root.ts";
import { identityOf, type Tab } from "./tab.ts";
import { FeatureRoot } from "./view/feature-root.ts";
import { Problem } from "./view/problem.ts";

export { planRoot, type Plan } from "./plan-root.ts";

const mounted = (
  plan: Plan,
  element: HTMLElement,
  id: string,
  arrivals: ReturnType<typeof makeArrivals>,
  place: Context.Service.Shape<typeof TabPlace>,
  requests: RootRequests,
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
              Context.add(NewTabRequests, requests.listen),
            ),
          ),
        ),
      );

// Ends once the browser has run what is queued, which includes the microtask in which a component
// shows what a request changed.
const nextTask = Effect.callback<void>((resume) => {
  const timer = setTimeout(() => resume(Effect.void), 0);
  return Effect.sync(() => clearTimeout(timer));
});

interface Shown {
  readonly element: HTMLElement;
  tab: Tab | undefined;
  root:
    | {
        key: string;
        readonly mounts: string | undefined;
        readonly feature: string | undefined;
        readonly content: { current: string };
        readonly scope: Scope.Closeable;
        readonly update: (plan: Plan) => void;
        readonly providers: ReadonlySet<string>;
        readonly requests: RootRequests;
      }
    | undefined;
  // Whether a new plan is waiting for the dialog of the root to close, or is being settled.
  settling: boolean;
}

// The content of every tab, each a root of its own in an element that stays the tab's for as long as
// the tab exists, wherever the layout moves it. A root keeps its state while its plan keeps its
// key, which holds the props, and holds the layers of the plugins whose Features it has while it shows
// a Feature. `follow` is `show` for a tab whose draft moved to another session: its root takes the new
// props and keeps its elements and its state. A root with a dialog open keeps its plan while a list
// only adds plugins, and takes the new plan once the dialog has closed and no request it was given is
// still being shown, as taking the root out would close the dialog and lose what was typed in it.
export const makeTabRoots = Effect.gen(function* () {
  const outer = yield* Effect.scope;
  const lock = yield* Semaphore.make(1);
  const places = yield* PlaceStore;
  const shown = new Map<string, Shown>();
  const arrivals = makeArrivals((id, on) =>
    shown.get(id)?.element.toggleAttribute(arrivingAttribute, on),
  );
  const newTabs = yield* Effect.serviceOption(NewTabListeners);
  const fork = Effect.runForkWith(yield* Effect.context<never>());
  let plugins: ReadonlyArray<Plugin> | undefined;

  const unmount = (entry: Shown) =>
    Effect.suspend(() => {
      const root = entry.root;
      entry.root = undefined;
      if (root === undefined) return Effect.void;
      root.requests.retire();
      return Scope.close(root.scope, Exit.void);
    });

  const holdsDialog = (entry: Shown) => entry.element.querySelector("dialog[open]") !== null;

  // Takes the plan a root was waiting for, once the dialog it has open is closed and the requests it
  // was given are shown. Waits outside the lock, so that no other root waits for it. Decides and
  // retires the root in one step, so that no request reaches a root that is about to go.
  const settle = (id: string, entry: Shown): Effect.Effect<void> =>
    Effect.gen(function* () {
      for (;;) {
        yield* nextTask;
        const root = entry.root;
        if (root === undefined) return void (entry.settling = false);
        const decided = yield* lock.withPermits(1)(
          Effect.gen(function* () {
            if (shown.get(id) !== entry || entry.root !== root) return "done";
            if (plugins === undefined || entry.tab === undefined) return "done";
            const plan = yield* planRoot(plugins, entry.tab);
            if (root.key === plan.key) return "done";
            if (root.requests.busy()) return "again";
            if (holdsDialog(entry)) return "waiting";
            yield* swap(id, entry, plan, entry.tab);
            return "done";
          }),
        );
        if (decided !== "again") {
          entry.settling = decided === "waiting";
          return;
        }
        yield* root.requests.whenIdle;
      }
    });

  const swap = (id: string, entry: Shown, plan: Plan, tab: Tab) =>
    Effect.gen(function* () {
      yield* unmount(entry);
      const scope = yield* Scope.fork(outer, "sequential");
      const held = plan._tag === "Show" ? yield* Scope.provide(plan.hold, scope) : true;
      if (!held) return yield* Scope.close(scope, Exit.void);
      const content = { current: identityOf(tab) };
      const place: Context.Service.Shape<typeof TabPlace> = {
        last: Effect.suspend(() => places.of(id, content.current).last),
        keep: (kept) => Effect.suspend(() => places.of(id, content.current).keep(kept)),
      };
      const requests = Option.isSome(newTabs) ? newTabs.value.root() : noRequests;
      const update = yield* mounted(plan, entry.element, id, arrivals, place, requests).pipe(
        Scope.provide(scope),
      );
      entry.root = {
        key: plan.key,
        mounts: plan._tag === "Show" ? plan.mounts : undefined,
        feature: plan._tag === "Show" ? plan.feature : undefined,
        content,
        scope,
        update,
        providers: plan._tag === "Show" ? plan.providers : new Set(),
        requests,
      };
    });

  const replan = (id: string, entry: Shown, change: "tab" | "follow" | "plugins") =>
    Effect.gen(function* () {
      if (plugins === undefined || entry.tab === undefined) return;
      const plan = yield* planRoot(plugins, entry.tab);
      if (entry.root?.key === plan.key) return;
      const root = entry.root;
      // A root waiting for its dialog to close takes the new props of a followed tab and keeps waiting.
      if (
        change === "follow" &&
        root !== undefined &&
        plan._tag === "Show" &&
        (root.mounts === plan.mounts || (entry.settling && root.feature === plan.feature))
      ) {
        root.key = `${root.mounts} ${plan.encoded}`;
        root.content.current = identityOf(entry.tab);
        return root.update(plan);
      }
      if (
        change === "plugins" &&
        root !== undefined &&
        plan._tag === "Show" &&
        [...root.providers].every((each) => plan.providers.has(each)) &&
        entry.element.querySelector("dialog") !== null
      ) {
        if (!entry.settling) {
          entry.settling = true;
          fork(Effect.forkIn(settle(id, entry), outer));
        }
        return;
      }
      yield* swap(id, entry, plan, entry.tab);
    });

  const closing = new MutationObserver(() => {
    for (const [id, entry] of shown)
      if (entry.settling && !holdsDialog(entry)) fork(Effect.forkIn(settle(id, entry), outer));
  });
  yield* Effect.addFinalizer(() => Effect.sync(() => closing.disconnect()));

  const showTab = (id: string, tab: Tab, change: "tab" | "follow") =>
    lock.withPermits(1)(
      Effect.suspend(() => {
        const entry = shown.get(id);
        if (entry === undefined) return Effect.void;
        const same = entry.tab !== undefined && identityOf(entry.tab) === identityOf(tab);
        entry.tab = tab;
        return replan(id, entry, same && change === "tab" ? "plugins" : change);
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
      shown.set(id, { element, tab: undefined, root: undefined, settling: false });
      closing.observe(element, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["open"],
      });
      return element;
    },
    show: (id: string, tab: Tab) => showTab(id, tab, "tab"),
    follow: (id: string, tab: Tab) => showTab(id, tab, "follow"),
    showPlugins: (list: ReadonlyArray<Plugin>) =>
      lock.withPermits(1)(
        Effect.suspend(() => {
          plugins = list;
          return Effect.forEach(shown, ([id, entry]) => replan(id, entry, "plugins"), {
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
