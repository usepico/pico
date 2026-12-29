import type { AddPanelPositionOptions, SerializedDockview } from "dockview";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Option from "effect/Option";
import type * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { ShownTabs } from "@usepico/ui/client";
import { element } from "@usepico/ui-page/element";
import { type OpenRequest, Plugins, ShellCommands, tellTabs } from "@usepico/ui-page/front-end";
import { makeMenu, offersOf } from "@usepico/ui-page/menu";
import { makeTabRoots } from "@usepico/ui-page/roots";
import type { Tab } from "@usepico/ui-page/tab";
import { makeTabTitles } from "@usepico/ui-page/titles";
import { LayoutStore, type Saved } from "../service/layout-store.ts";
import { makeBarSlot } from "./bar.ts";
import { followDrafts } from "./follow.ts";
import { makeMarks } from "./marks.ts";
import { makeOpening } from "./opening.ts";
import { makeContextMenus } from "./menus.ts";
import { makeNotice } from "./closed/notice.ts";
import { makeRenaming } from "./rename.ts";
import { makeReopen } from "./closed/reopen.ts";
import { shownIn } from "./open.ts";
import { listenForPointers } from "./pointer.ts";
import { savedDock } from "./sidebar/sidebar.ts";
import { makeSidebarControls } from "./sidebar/sidebar-controls.ts";
import { firstFree, makeSpace, panelsOf, type Space, tabComponent } from "./space.ts";
import { settleChip, showStrip, type StripActions } from "./strip.ts";
import { tabsOf } from "./told.ts";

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
    const barSlot = makeBarSlot(roots, () => dropClosedTabs());

    const currentSpace = () => spaces.find((space) => space.id === current);

    const spaceOfTab = (id: string) => spaces.find((space) => space.api.getPanel(id) !== undefined);

    const marks = makeMarks(() => spaces);

    const titles = yield* makeTabTitles(
      (id, title) => spaceOfTab(id)?.api.getPanel(id)?.api.setTitle(title),
      marks.set,
    );

    // dockview tells of a change once the task that made it ends, so a tab that moves is always in a Space.
    const save = () => {
      marks.paintAll();
      if (loading) return;
      tellTabs(shown, tabsOf(spaces, current, sidebars.chosen()));
      const [first, ...rest] = spaces.map((space) => ({
        id: space.id,
        title: space.title,
        dock: savedDock(space),
        recent: space.recent,
      }));
      if (first !== undefined) store.save({ current, spaces: [first, ...rest] });
    };

    const sidebars = makeSidebarControls({
      spaces: () => spaces,
      current: currentSpace,
      menu,
      newId: () => newId("tab"),
      changed: save,
    });
    bar.append(sidebars.button, strip, status, barSlot.end);
    yield* SubscriptionRef.set(yield* ShellCommands, sidebars.commands);

    const renaming = makeRenaming({
      spaces: () => spaces,
      strip,
      redraw: () => showSpaces(),
      settle: (space) => settleChip(strip, space, space.id === current, stripActions()),
      changed: save,
    });
    const reopening = yield* makeReopen({
      spaces: () => spaces,
      current: currentSpace,
      addSpace: (title, saved, at) => addSpace(title, saved, at),
      addTab: (space, tab, position, moved) => addTab(space, tab, position, moved),
      showTitles: (space) => showTitles(space),
      showTitle: (id, tab, title) => titles.show(id, tab, title),
      switchTo: (space) => switchTo(space),
      run,
      notice: yield* makeNotice(container),
    });

    const { moveTab, open, dropClosedTabs } = makeOpening({
      spaces: () => spaces,
      spaceOfTab,
      held: barSlot.has,
      roots,
      titles,
      run,
      save,
      addTab: (space, tab, position, moved) => addTab(space, tab, position, moved),
      newSpace: () => newSpace(),
      switchTo: (space) => switchTo(space),
      quietly: (f) => reopening.quietly(f),
    });

    const addSpace = (
      title: string,
      saved?: {
        readonly id: string;
        readonly dock: SerializedDockview;
        readonly recent: ReadonlyArray<string>;
      },
      at = spaces.length,
    ) => {
      const id = saved?.id ?? newId("space");
      const space = makeSpace({
        id,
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
        marked: marks.has,
        changed: save,
        removed: (gone) => {
          dropClosedTabs();
          reopening.tabGone(id, gone);
        },
      });
      spaces.splice(at, 0, space);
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

    const showTitles = (space: Space) => {
      for (const { id, feature, props } of (panelsOf(space) ?? []).flatMap(({ tabs }) => tabs))
        titles.show(id, { feature, props }, space.api.getPanel(id)?.title);
    };

    const stripActions = (): StripActions => ({
      switchTo: (id) => switchTo(spaces.find((space) => space.id === id)),
      close: closeSpace,
      add: () => {
        const space = newSpace();
        space.api.addGroup();
        switchTo(space);
      },
      rename: renaming.start,
      drop: moveTab,
    });

    const showSpaces = () => {
      for (const space of spaces) {
        const shown = space.id === current;
        if (space.element.hidden !== shown) continue;
        space.element.hidden = !shown;
        if (shown) space.api.layout(space.element.clientWidth, space.element.clientHeight, true);
      }
      showStrip(strip, spaces, current, stripActions(), renaming.field());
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
      const gone = spaces[at];
      if (gone === undefined || spaces.length < 2) return;
      renaming.cancel(id);
      reopening.spaceGone(gone, at);
      spaces = spaces.filter((space) => space !== gone);
      if (current === id) current = (spaces[Math.max(0, at - 1)] ?? spaces[0])?.id ?? "";
      reopening.quietly(() => gone.api.dispose());
      gone.element.remove();
      dropClosedTabs();
      showSpaces();
      save();
    };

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
          showTitles(space);
        }
        current = saved.current;
      });

    const fresh = () => {
      reopening.quietly(() => {
        for (const space of spaces) space.api.dispose();
      });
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
    yield* Effect.forkScoped(
      followDrafts({ spaces: () => spaces, titles, roots, save, closed: reopening }),
    );

    const menus = makeContextMenus({
      menu,
      spaces: () => spaces,
      spaceOfTab,
      reopening,
      renaming,
      moveTab,
      closeSpace,
    });
    yield* listenForPointers({
      close: ({ kind, id }) => (kind === "tab" ? menus.closeTab(id) : closeSpace(id)),
      menu: ({ kind, id }, at) => (kind === "tab" ? menus.tab(id, at) : menus.space(id, at)),
    });
    // Each list reaches the tabs ahead of the openers. Behind them, a tab would show for a moment what is left
    // of the last list, and then be built again.
    const shownLists = Stream.tap(pluginLists, (plugins) =>
      Effect.andThen(
        Effect.sync(() => {
          sidebars.offer(plugins);
          menu.update({ plugins, openers: [] });
          titles.showPlugins(plugins);
        }),
        Effect.andThen(roots.showPlugins(plugins), barSlot.show(plugins)),
      ),
    );
    yield* Effect.forkScoped(
      Stream.runForEach(offersOf(shownLists), (offer) => Effect.sync(() => menu.update(offer))),
    );
  });
