import type { AddPanelPositionOptions } from "dockview";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Option from "effect/Option";
import type * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import type { ShownTabs } from "@usepico/ui/client";
import { element } from "@usepico/ui-page/element";
import { type OpenRequest, Plugins, tellTabs } from "@usepico/ui-page/front-end";
import { makeMenu } from "@usepico/ui-page/menu";
import { makeTabRoots } from "@usepico/ui-page/roots";
import { identityOf, type Tab } from "@usepico/ui-page/tab";
import { makeTabTitles } from "@usepico/ui-page/titles";
import { LayoutStore, makeIds, type Saved } from "../service/layout-store.ts";
import { makeBarSlot } from "./bar.ts";
import { followDrafts } from "./follow.ts";
import { makeMarks } from "./marks.ts";
import { makeOpening } from "./opening.ts";
import { makeRecent } from "./recent/switcher.ts";
import { followPluginLists } from "./plugin-lists.ts";
import { serveMenus } from "./menus.ts";
import { makeNotice } from "./closed/notice.ts";
import { firstSpace } from "./presets/first-open.ts";
import { makePresets } from "./presets/presets.ts";
import { fitSpace } from "./presets/shares.ts";
import { makeRenaming } from "./rename.ts";
import { makeReopen } from "./closed/reopen.ts";
import { makeSidebarControls } from "./sidebar/sidebar-controls.ts";
import {
  firstFree,
  makeSpace,
  panelsOf,
  type SavedSpace,
  savedSpace,
  type Space,
  tabComponent,
} from "./space.ts";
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
    const ids = makeIds();

    const strip = element("nav", "pico-spaces");
    strip.setAttribute("aria-label", "Spaces");
    const bar = element("div", "pico-bar");
    const docks = element("div", "pico-docks");
    container.replaceChildren(bar, docks);
    const menu = makeMenu(container);
    const barSlot = makeBarSlot(roots, () => dropClosedTabs());

    const currentSpace = () => spaces.find((space) => space.id === current);

    // The Space that shows the tab of a reveal, the current one first, else the current one.
    const spaceShowing = (tab: Tab) => {
      const shows = (space: Space) =>
        panelsOf(space)?.some((panel) =>
          panel.tabs.some((each) => each.identity === identityOf(tab)),
        ) === true;
      const here = currentSpace();
      return here !== undefined && shows(here) ? here : (spaces.find(shows) ?? here);
    };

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
      recent.observe();
      tellTabs(shown, tabsOf(spaces, current, sidebars.chosen()));
      presets.refresh();
      if (presets.holdsSave()) return;
      const [first, ...rest] = spaces.map((space) => ({
        ...savedSpace(space),
        title: space.title,
      }));
      if (first !== undefined) store.save({ current, spaces: [first, ...rest] });
    };

    const sidebars = makeSidebarControls({
      spaces: () => spaces,
      current: currentSpace,
      menu,
      newId: () => ids.next("tab"),
      changed: save,
    });
    bar.append(sidebars.button, strip, status, barSlot.end);

    const renaming = makeRenaming({
      spaces: () => spaces,
      strip,
      redraw: () => showSpaces(),
      settle: (space) => settleChip(strip, space, space.id === current, stripActions()),
      changed: save,
      started: () => presets.touched(),
    });
    const notice = yield* makeNotice(container);
    const reopening = yield* makeReopen({
      spaces: () => spaces,
      current: currentSpace,
      addSpace: (title, saved, at) => addSpace(title, saved, at),
      addTab: (space, tab, position, moved) => addTab(space, tab, position, moved),
      showTitles: (space) => showTitles(space),
      showTitle: (id, tab, title) => titles.show(id, tab, title),
      switchTo: (space) => switchTo(space),
      run,
      notice,
    });

    const { moveTab, open, dropClosedTabs, focusTab } = makeOpening({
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

    const addSpace = (title: string, saved?: SavedSpace, at = spaces.length) => {
      const id = saved?.id ?? ids.next("space");
      const space = makeSpace({
        watermark: presets.watermark,
        id,
        title,
        parent: docks,
        roots,
        saved,
        show: (tab, shown) => run(roots.show(tab, shown)),
        menu: (target, group, anchor) =>
          menu.show(anchor, (make) => presets.start(target, group.id, make)),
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
      space.blank = false;
      presets.drop(space);
      const panel = space.api.addPanel({
        id: moved?.id ?? ids.next("tab"),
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

    const presets = makePresets({
      docks,
      spaces: () => spaces,
      current: currentSpace,
      menu,
      run,
      notice,
      addTab: (space, tab, position) => addTab(space, tab, position),
      newSpace: () => newSpace(),
      switchTo: (space) => switchTo(space),
      sidebars,
      changed: save,
      renaming,
      reopening,
      open,
      focusTab: (id) => focusTab(id, false),
    });

    const stripActions = (): StripActions => ({
      switchTo: (id) => switchTo(spaces.find((space) => space.id === id)),
      close: closeSpace,
      add: () => presets.addBlank(currentSpace()),
      more: presets.chevron,
      rename: renaming.start,
      drop: moveTab,
    });

    const showSpaces = () => {
      for (const space of spaces) {
        const shown = space.id === current;
        if (space.element.hidden !== shown) continue;
        space.element.hidden = !shown;
        if (shown) fitSpace(space);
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
      renaming.finish(id);
      presets.drop(gone);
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
        ids.after(saved);
        for (const { title, ...dock } of saved.spaces) showTitles(addSpace(title, dock));
        current = saved.current;
      });

    const fresh = () => {
      reopening.quietly(() => {
        for (const space of spaces) space.api.dispose();
      });
      spaces = [];
      docks.replaceChildren();
      const space = addSpace(firstSpace);
      space.blank = true;
      space.api.addGroup();
      current = space.id;
      presets.begin();
    };

    const recent = yield* makeRecent({
      container,
      spaces: () => spaces,
      current: currentSpace,
      spaceOfTab,
      switchTo: (space) => switchTo(space),
      focus: (id) => focusTab(id, true),
    });

    const stored = yield* store.load;
    if (Option.isNone(stored)) fresh();
    else
      yield* restore(stored.value).pipe(
        Effect.catchCause((cause) =>
          Effect.andThen(
            Effect.logWarning("the stored layout could not be shown; starting afresh", cause),
            Effect.sync(fresh),
          ),
        ),
      );
    recent.seed();
    loading = false;
    showSpaces();
    save();

    yield* Effect.forkScoped(
      Effect.forever(
        Effect.flatMap(Queue.take(requests), (request) => {
          const space = request.where === "reveal" ? spaceShowing(request) : currentSpace();
          return space === undefined ? Effect.void : open(space, request);
        }),
      ),
    );
    yield* Effect.forkScoped(
      followDrafts({ spaces: () => spaces, titles, roots, save, closed: reopening }),
    );

    yield* serveMenus({
      menu,
      spaces: () => spaces,
      spaceOfTab,
      current: currentSpace,
      reopening,
      renaming,
      moveTab,
      closeSpace,
      recent,
      sidebars: sidebars.commands,
      roots,
      run,
    });
    yield* followPluginLists({
      lists: pluginLists,
      sidebars,
      menu,
      titles,
      roots,
      barSlot,
      presets,
    });
  });
