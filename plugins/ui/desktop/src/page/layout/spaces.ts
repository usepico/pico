import type { AddPanelPositionOptions, SerializedDockview } from "dockview";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { implementationOf, makeTabRoots } from "../roots.ts";
import type { OpenRequest } from "../service/layout.ts";
import { LayoutStore, type Saved, type Tab } from "../service/layout-store.ts";
import { type Plugin, Plugins } from "../service/plugins.ts";
import { element } from "./element.ts";
import { makeMenu } from "./menu.ts";
import { decide, identityOf } from "./open.ts";
import { makeSpace, panelsOf, type Space, tabComponent, tabOf } from "./space.ts";
import { showStrip } from "./strip.ts";

const firstFree = (titles: ReadonlyArray<string>) => {
  let n = 1;
  while (titles.includes(`Space ${n}`)) n += 1;
  return `Space ${n}`;
};

// The window's Spaces, a strip to switch, add, close and drop tabs on them, and the Layout.open
// requests of plugin components carried out in the current Space, in order. Every change is saved to the
// device database, and the saved layout is shown at start.
export const showLayout = (container: HTMLElement, requests: Queue.Dequeue<OpenRequest>) =>
  Effect.gen(function* () {
    const roots = yield* makeTabRoots;
    const store = yield* LayoutStore;
    const { plugins: pluginLists } = yield* Plugins;
    const run = yield* FiberSet.makeRuntime<never, unknown, never>();
    const saves = yield* Queue.sliding<Saved>(1);

    let plugins: ReadonlyArray<Plugin> = [];
    let spaces: Array<Space> = [];
    let current = "";
    let loading = true;
    // Ids are never reused, so a closed tab's content cannot come back under a new tab.
    let made = 0;
    const newId = (kind: "space" | "tab") => {
      made += 1;
      return `${kind}-${made}`;
    };

    const strip = element("nav", "pico-spaces");
    strip.setAttribute("aria-label", "Spaces");
    const docks = element("div", "pico-docks");
    container.replaceChildren(strip, docks);
    const menu = makeMenu(container);

    const spaceOfTab = (id: string) => spaces.find((space) => space.api.getPanel(id) !== undefined);

    const save = () => {
      if (loading) return;
      const [first, ...rest] = spaces.map(({ id, title, api }) => ({
        id,
        title,
        dock: api.toJSON(),
      }));
      if (first !== undefined) Queue.offerUnsafe(saves, { current, spaces: [first, ...rest] });
    };

    // A tab's content leaves with the last Space that holds it; a tab moved between Spaces is held
    // again by the time this runs.
    const dropClosedTabs = () =>
      run(
        Effect.andThen(
          Effect.yieldNow,
          roots.keepOnly((id) => spaceOfTab(id) !== undefined),
        ),
      );

    const addSpace = (
      title: string,
      saved?: { readonly id: string; readonly dock: SerializedDockview },
    ) => {
      const space = makeSpace({
        id: saved?.id ?? newId("space"),
        title,
        parent: docks,
        roots,
        dock: saved?.dock,
        show: (tab, shown) => run(roots.show(tab, shown)),
        menu: (target, group, anchor) =>
          menu.show(anchor, plugins, (feature) =>
            run(open(target, { feature, props: {}, where: "tab", caller: null }, group.id)),
          ),
        changed: save,
        removed: dropClosedTabs,
      });
      spaces.push(space);
      return space;
    };

    const newSpace = () => addSpace(firstFree(spaces.map(({ title }) => title)));

    const addTab = (space: Space, tab: Tab, position?: AddPanelPositionOptions) =>
      space.api.addPanel({
        id: newId("tab"),
        component: tabComponent,
        title: tab.feature,
        params: tab,
        ...(position === undefined ? {} : { position }),
      });

    const showSpaces = () => {
      for (const space of spaces) {
        const shown = space.id === current;
        if (space.element.hidden !== shown) continue;
        space.element.hidden = !shown;
        if (shown) space.api.layout(space.element.clientWidth, space.element.clientHeight, true);
      }
      showStrip(strip, spaces, current, {
        switchTo: (id) => switchTo(spaces.find((space) => space.id === id)),
        close: closeSpace,
        add: () => {
          const space = newSpace();
          space.api.addGroup();
          switchTo(space);
        },
        drop: moveTab,
      });
    };

    const switchTo = (space: Space | undefined) => {
      if (space === undefined) return;
      current = space.id;
      showSpaces();
      save();
    };

    const closeSpace = (id: string) => {
      const at = spaces.findIndex((space) => space.id === id);
      const closed = spaces[at];
      if (closed === undefined || spaces.length < 2) return;
      spaces = spaces.filter((space) => space !== closed);
      if (current === id) current = (spaces[Math.max(0, at - 1)] ?? spaces[0])?.id ?? "";
      closed.api.dispose();
      closed.element.remove();
      dropClosedTabs();
      showSpaces();
      save();
    };

    const moveTab = (id: string, to: { readonly space: string } | "new") => {
      const source = spaceOfTab(id);
      const panel = source?.api.getPanel(id);
      const tab = panel === undefined ? undefined : Option.getOrUndefined(tabOf(panel));
      if (
        source === undefined ||
        panel === undefined ||
        tab === undefined ||
        (to !== "new" && to.space === source.id)
      )
        return;
      const target = to === "new" ? newSpace() : spaces.find((space) => space.id === to.space);
      if (target === undefined) return;
      source.api.removePanel(panel);
      const group = target.api.groups.find((each) => each.id === target.recent[0]);
      target.api.addPanel({
        id,
        component: tabComponent,
        title: tab.feature,
        params: tab,
        ...(group === undefined ? {} : { position: { referenceGroup: group } }),
      });
      switchTo(target);
    };

    const open = (space: Space, request: OpenRequest, into?: string) =>
      Effect.gen(function* () {
        const found = implementationOf(plugins, request.feature);
        const props =
          found === undefined
            ? request.props
            : yield* Schema.encodeUnknownEffect(found.implementation.component.props)(
                request.props,
              );
        const tab: Tab = { feature: request.feature, props };
        const panels = panelsOf(space);
        if (panels === undefined) return;
        const decision = decide(panels, {
          identity: identityOf(tab),
          where: request.where,
          caller: request.caller,
          into,
        });
        const groupOf = (id: string) => space.api.groups.find((group) => group.id === id);
        switch (decision._tag) {
          case "Focus":
            return space.api.getPanel(decision.tab)?.api.setActive();
          case "Add": {
            const group = groupOf(decision.panel);
            addTab(space, tab, group === undefined ? undefined : { referenceGroup: group });
            return;
          }
          case "SplitRight": {
            const group = groupOf(decision.panel);
            const at = group === undefined ? undefined : { referenceGroup: group };
            addTab(space, tab, at === undefined ? undefined : { ...at, direction: "right" });
            return;
          }
          case "Replace": {
            const panel = space.api.getPanel(decision.tab);
            if (panel === undefined) return;
            panel.api.updateParameters(tab);
            panel.api.setTitle(tab.feature);
            panel.api.setActive();
            yield* roots.show(panel.id, tab);
            save();
            return;
          }
          case "NewSpace": {
            const added = newSpace();
            addTab(added, tab);
            switchTo(added);
            return;
          }
        }
      }).pipe(
        Effect.catchCause((cause) => Effect.logWarning(`could not open ${request.feature}`, cause)),
      );

    const restore = (saved: Saved) =>
      Effect.try(() => {
        made = Math.max(
          0,
          ...saved.spaces
            .flatMap(({ id, dock }) => [id, ...Object.keys(dock.panels)])
            .map((id) => Number(/-(\d+)$/u.exec(id)?.[1] ?? 0)),
        );
        for (const { id, title, dock } of saved.spaces) addSpace(title, { id, dock });
        current = saved.current;
      });

    const fresh = () => {
      for (const space of spaces) space.api.dispose();
      spaces = [];
      docks.replaceChildren();
      const space = addSpace("Space 1");
      space.api.addGroup();
      current = space.id;
    };

    yield* Option.match(yield* store.load, {
      onNone: () => Effect.sync(fresh),
      onSome: (saved) =>
        restore(saved).pipe(
          Effect.catchCause((cause) =>
            Effect.andThen(
              Effect.logWarning("the stored layout could not be shown; starting afresh", cause),
              Effect.sync(fresh),
            ),
          ),
        ),
    });
    loading = false;
    showSpaces();
    save();

    yield* Effect.forkScoped(Effect.forever(Effect.flatMap(Queue.take(saves), store.save)));
    yield* Effect.forkScoped(
      Effect.forever(
        Effect.flatMap(Queue.take(requests), (request) => {
          const space = spaces.find(({ id }) => id === current);
          return space === undefined ? Effect.void : open(space, request);
        }),
      ),
    );
    yield* Effect.forkScoped(
      Stream.runForEach(pluginLists, (list) =>
        Effect.andThen(
          Effect.sync(() => {
            plugins = list;
          }),
          roots.showPlugins(list),
        ),
      ),
    );
  });
