import type { AddPanelPositionOptions, SerializedDockview } from "dockview";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Option from "effect/Option";
import type * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { Drafts, type ShownTabs } from "@usepico/ui/client";
import { element } from "@usepico/ui-page/element";
import { type OpenRequest, Plugins, tellTabs } from "@usepico/ui-page/front-end";
import { makeMenu, offersOf } from "@usepico/ui-page/menu";
import { makeTabRoots } from "@usepico/ui-page/roots";
import { followed, identityOf, type Tab } from "@usepico/ui-page/tab";
import { makeTabTitles } from "@usepico/ui-page/titles";
import { LayoutStore, type Saved } from "../service/layout-store.ts";
import { focusOpened, refocus } from "./focus.ts";
import { decide, shownIn } from "./open.ts";
import { savedDock } from "./sidebar.ts";
import { makeSidebarControls } from "./sidebar-controls.ts";
import { makeSpace, panelsOf, type Space, tabComponent, tabOf } from "./space.ts";
import { showStrip } from "./strip.ts";

const firstFree = (titles: ReadonlyArray<string>) => {
  let n = 1;
  while (titles.includes(`Space ${n}`)) n += 1;
  return `Space ${n}`;
};

// The window's Spaces, a strip to switch, add, close and drop tabs on them, with status at its end,
// the controls of their sidebars, and the Layout.open requests of plugin components carried out in
// the current Space, in order. Every change is saved to the device database, and the saved layout is
// shown at start. shown gets the tabs from then on.
export const showLayout = (
  container: HTMLElement,
  requests: Queue.Dequeue<OpenRequest>,
  shown: PubSub.PubSub<ShownTabs>,
  status: HTMLElement,
) =>
  Effect.gen(function* () {
    const roots = yield* makeTabRoots;
    const store = yield* LayoutStore;
    const { plugins: pluginLists } = yield* Plugins;
    const drafts = yield* Drafts;
    const run = yield* FiberSet.makeRuntime<never, unknown, never>();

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
    const bar = element("div", "pico-bar");
    const docks = element("div", "pico-docks");
    container.replaceChildren(bar, docks);
    const menu = makeMenu(container);

    const currentSpace = () => spaces.find((space) => space.id === current);

    const spaceOfTab = (id: string) => spaces.find((space) => space.api.getPanel(id) !== undefined);

    const titles = yield* makeTabTitles((id, title) =>
      spaceOfTab(id)?.api.getPanel(id)?.api.setTitle(title),
    );

    const tabsOf = (each: ReadonlyArray<Space>) =>
      each.flatMap((space) => shownIn(panelsOf(space) ?? []));

    // dockview tells of a change once the task that made it ends, so a tab that moves is always in a Space.
    const save = () => {
      if (loading) return;
      tellTabs(shown, {
        near: tabsOf(spaces.filter(({ id }) => id === current)),
        others: tabsOf(spaces.filter(({ id }) => id !== current)),
      });
      const [first, ...rest] = spaces.map((space) => ({
        id: space.id,
        title: space.title,
        dock: savedDock(space),
        recent: space.recent,
      }));
      if (first !== undefined) store.save({ current, spaces: [first, ...rest] });
    };

    const sidebars = yield* makeSidebarControls({
      spaces: () => spaces,
      current: currentSpace,
      menu,
      newId: () => newId("tab"),
      changed: save,
    });
    bar.append(sidebars.button, strip, status);

    // A tab's content leaves with the last Space that holds it; a tab moved between Spaces is held
    // again by the time this runs.
    const dropClosedTabs = () =>
      run(
        Effect.andThen(
          Effect.yieldNow,
          Effect.suspend(() => {
            const live = (id: string) => spaceOfTab(id) !== undefined;
            titles.keepOnly(live);
            return roots.keepOnly(live);
          }),
        ),
      );

    const addSpace = (
      title: string,
      saved?: {
        readonly id: string;
        readonly dock: SerializedDockview;
        readonly recent: ReadonlyArray<string>;
      },
    ) => {
      const space = makeSpace({
        id: saved?.id ?? newId("space"),
        title,
        parent: docks,
        roots,
        saved,
        show: (tab, shown) => run(roots.show(tab, shown)),
        menu: (target, group, anchor) =>
          menu.show(anchor, (make) =>
            run(
              Effect.flatMap(
                make(shownIn((panelsOf(target) ?? []).filter(({ id }) => id === group.id))),
                (tab) => open(target, { ...tab, where: "tab", caller: null }, group.id),
              ),
            ),
          ),
        sidebarMenu: sidebars.showMenu,
        changed: save,
        removed: dropClosedTabs,
      });
      spaces.push(space);
      return space;
    };

    const newSpace = () => addSpace(firstFree(spaces.map(({ title }) => title)));

    // A tab moved from another Space keeps its id, and with it its content, and its title.
    const addTab = (
      space: Space,
      tab: Tab,
      position?: AddPanelPositionOptions,
      moved?: { readonly id: string; readonly title: string | undefined },
    ) => {
      const panel = space.api.addPanel({
        id: moved?.id ?? newId("tab"),
        component: tabComponent,
        title: moved?.title ?? "",
        params: tab,
        ...(position === undefined ? {} : { position }),
      });
      if (moved === undefined) titles.show(panel.id, tab);
      return panel;
    };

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
      sidebars.refresh();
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
      const into = panelsOf(target)?.[0].id;
      addTab(target, tab, into === undefined ? undefined : { referenceGroup: into }, panel);
      switchTo(target);
    };

    const open = (space: Space, request: OpenRequest, into?: string) =>
      Effect.gen(function* () {
        const tab: Tab = { feature: request.feature, props: request.props };
        const panels = panelsOf(space);
        if (panels === undefined) return;
        const decision = decide(panels, {
          feature: tab.feature,
          identity: identityOf(tab),
          where: request.where,
          caller: request.caller,
          into,
        });
        switch (decision._tag) {
          case "Focus":
            space.api.getPanel(decision.tab)?.api.setActive();
            return decision.tab;
          case "Add":
            return addTab(space, tab, { referenceGroup: decision.panel }).id;
          case "SplitRight":
            return addTab(space, tab, { referenceGroup: decision.panel, direction: "right" }).id;
          case "Replace": {
            const panel = space.api.getPanel(decision.tab);
            if (panel === undefined) return;
            panel.api.updateParameters(tab);
            titles.show(panel.id, tab);
            panel.api.setActive();
            yield* roots.show(panel.id, tab);
            save();
            return panel.id;
          }
          case "NewSpace": {
            const added = newSpace();
            const { id } = addTab(added, tab);
            switchTo(added);
            return id;
          }
        }
      }).pipe(
        Effect.map((id) => {
          if (id !== undefined) run(focusOpened(roots.elementOf(id)));
        }),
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
        for (const { title, ...dock } of saved.spaces) {
          const space = addSpace(title, dock);
          for (const { id, feature, props } of (panelsOf(space) ?? []).flatMap(({ tabs }) => tabs))
            titles.show(id, { feature, props }, space.api.getPanel(id)?.title);
        }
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

    yield* Effect.forkScoped(
      Effect.forever(
        Effect.flatMap(Queue.take(requests), (request) => {
          const space = currentSpace();
          return space === undefined ? Effect.void : open(space, request);
        }),
      ),
    );
    // A tab of a draft that moved to another id shows the draft at its new id, in the place it had, also
    // when the window was closed between the move and the layout's write.
    yield* Effect.forkScoped(
      Stream.runForEach(drafts.all, (all) =>
        Effect.gen(function* () {
          for (const { session, from } of all) {
            if (from === undefined) continue;
            for (const space of spaces)
              for (const panel of space.api.panels) {
                const tab = Option.flatMap(tabOf(panel), (shown) =>
                  Option.fromNullishOr(followed(shown, from, session)),
                );
                if (Option.isNone(tab)) continue;
                panel.api.updateParameters(tab.value);
                titles.show(panel.id, tab.value);
                const content = roots.elementOf(panel.id);
                const focused = content.contains(document.activeElement);
                yield* roots.show(panel.id, tab.value);
                if (focused) yield* refocus(content);
                save();
              }
          }
        }),
      ),
    );
    // Each list reaches the tabs ahead of the openers. Behind them, a tab would show for a moment what is left
    // of the last list, and then be built again.
    const shownLists = Stream.tap(pluginLists, (plugins) =>
      Effect.andThen(
        Effect.sync(() => {
          sidebars.offer(plugins);
          menu.update({ plugins, openers: [] });
          titles.showPlugins(plugins);
        }),
        roots.showPlugins(plugins),
      ),
    );
    yield* Effect.forkScoped(
      Stream.runForEach(offersOf(shownLists), (offer) => Effect.sync(() => menu.update(offer))),
    );
  });
