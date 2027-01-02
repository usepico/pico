import type { AddPanelPositionOptions, DockviewGroupPanel, IDockviewPanel } from "dockview";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import type { NewTabRequest, PanelId, UiPlugin } from "@usepico/ui/client";
import {
  firstOpenIn,
  type OpenRequest,
  type Plugin,
  presetsOf,
  type ReadyPreset,
} from "@usepico/ui-page/front-end";
import type { makeMenu, OfferedOpener, Row } from "@usepico/ui-page/menu";
import type { Tab } from "@usepico/ui-page/tab";
import { layOut } from "./apply.ts";
import { makeEmptyPanels } from "./empty-panel.ts";
import { isPristine, resolveFirstOpen } from "./first-open.ts";
import { type Growth, grow } from "./grow.ts";
import { areaOf, layoutOf, pictureOf } from "./picture.ts";
import { sidebarOf } from "../sidebar/sidebar.ts";
import { holdsPanel, panelId, shownIn } from "../open.ts";
import { makeNewTab } from "./new-tab.ts";
import { addButtonOf, type GroupId, groupIdOf, panelsOf, type Space } from "../space.ts";

interface Running {
  fiber: Fiber.Fiber<unknown, unknown> | undefined;
  readonly auto: boolean;
}

// The layouts a Space can start from: the page of a blank Space, the menu beside the strip's +, the Space
// the first open makes, and the preset that runs for each of them. A Space has at most one preset running;
// a tab opening in it, or its closing, drops that one, and so does the user's own change while the first
// open's preset runs.
export const makePresets = (host: {
  readonly docks: HTMLElement;
  readonly spaces: () => ReadonlyArray<Space>;
  readonly current: () => Space | undefined;
  readonly menu: ReturnType<typeof makeMenu>;
  readonly run: (effect: Effect.Effect<unknown>) => Fiber.Fiber<unknown, unknown>;
  readonly notice: {
    readonly show: (message: string, label: string, act: () => void) => void;
  };
  readonly addTab: (space: Space, tab: Tab, position: AddPanelPositionOptions) => IDockviewPanel;
  readonly newSpace: () => Space;
  readonly switchTo: (space: Space) => void;
  readonly sidebars: {
    readonly setTo: (space: Space, tab: Tab | null) => void;
    readonly copy: (from: Space, to: Space) => void;
    readonly titleOf: (space: Space) => string | undefined;
  };
  readonly changed: () => void;
  readonly renaming: { readonly set: (space: Space, name: string) => void };
  readonly reopening: {
    readonly label: () => string;
    readonly canReopen: () => boolean;
    readonly reopenNewest: () => void;
  };
  readonly open: (space: Space, request: OpenRequest) => Effect.Effect<void>;
  readonly focusTab: (id: string) => void;
  readonly send: (id: string, request: NewTabRequest, fallback: () => void) => boolean;
}) => {
  let presets: ReadonlyArray<ReadyPreset> = [];
  let openers: ReadonlyArray<UiPlugin.Opener> = [];
  let named: string | null = null;
  let pending = false;
  const running = new Map<string, Running>();

  // Where a Panel is now: its Space, else the current one, and the tabs of the Panel, else those of the Panel
  // in use.
  const placeOf = (panel: PanelId) => {
    const space = host.spaces().find((each) => holdsPanel(each, panel)) ?? host.current();
    if (space === undefined) return undefined;
    const panels = panelsOf(space) ?? [];
    const named = panels.filter(({ id }) => panelId(space.id, id) === panel);
    return { space, tabs: shownIn(named.length > 0 ? named : panels.slice(0, 1)) };
  };

  // Runs an opener of the + menu for a Panel, and opens the tab it answers in that Panel, or in the Panel in
  // use once that is gone. The place is looked up again when the tab is ready, and the window stays in its
  // Space.
  const opened = (panel: PanelId, make: UiPlugin.Opener["open"]) => {
    const start = placeOf(panel);
    if (start === undefined) return Effect.void;
    return Effect.flatMap(make(start.tabs), (tab) => {
      const end = placeOf(panel);
      return end === undefined
        ? Effect.void
        : host.open(end.space, { ...tab, where: "tab", caller: null, focus: true, into: panel });
    });
  };

  const startFor = (panel: PanelId, make: UiPlugin.Opener["open"]) => {
    endFirstOpen();
    return host.run(opened(panel, make));
  };

  const start = (space: Space, group: GroupId, make: UiPlugin.Opener["open"]) =>
    startFor(panelId(space.id, group), make);

  // The openers as a plugin runs them for any Panel of the window, in the window's own fiber as a choice in
  // the menu is, so that it finishes when its caller is interrupted. A Panel of a Space that is not shown
  // shows that Space first.
  const readyOpeners = (
    offered: ReadonlyArray<OfferedOpener>,
  ): ReadonlyArray<UiPlugin.ReadyOpener> =>
    offered.map(({ plugin, label, open }) => ({
      plugin,
      label,
      run: (panel) =>
        Effect.suspend(() => {
          const space = placeOf(panel)?.space;
          if (space === undefined) return Effect.void;
          if (space !== host.current()) host.switchTo(space);
          return Effect.asVoid(Fiber.await(startFor(panel, open)));
        }),
    }));

  // The preset the first-open hook names comes first, and the rest follow in the order of the plugins.
  const ordered = () => [
    ...presets.filter(({ id }) => id === named),
    ...presets.filter(({ id }) => id !== named),
  ];

  const newTab = makeNewTab(host.send, (panel) => placeOf(panel)?.tabs ?? []);

  const empty = makeEmptyPanels({
    docks: host.docks,
    presets: ordered,
    openers: () => openers,
    pending: () => pending,
    sidebarTitle: host.sidebars.titleOf,
    reopenLabel: () => (host.reopening.canReopen() ? host.reopening.label() : undefined),
    choose: (space, preset, picture) => choose(space, preset, rectsOf(picture)),
    rename: host.renaming.set,
    start,
    openMenu: (space, group) => {
      const found = space.api.groups.find(({ id }) => id === group);
      if (found !== undefined) addButtonOf(found)?.click();
    },
    reopen: () => host.reopening.reopenNewest(),
    touched: () => endFirstOpen(),
  });

  const drop = (space: Space) => {
    const held = running.get(space.id);
    running.delete(space.id);
    held?.fiber?.interruptUnsafe();
  };

  const rectsOf = (picture: HTMLElement | undefined) =>
    new Map(
      [
        ...(picture?.querySelectorAll<HTMLElement>("[data-panel], .pico-picture-sidebar") ?? []),
      ].map((box) => [box.dataset["panel"] ?? "sidebar", box.getBoundingClientRect()] as const),
    );

  const applied = (
    space: Space,
    preset: ReadyPreset,
    tabs: Parameters<typeof layOut>[2],
    from: ReadonlyMap<string, DOMRect>,
    auto: boolean,
  ) => {
    host.sidebars.setTo(space, preset.sidebar);
    const wide = space.element.clientWidth;
    const high = space.element.clientHeight;
    if (wide > 0 && high > 0) space.api.layout(wide, high, true);
    const names = layOut(space, preset, tabs, host.addTab);
    space.blank = false;
    const growths: Array<Growth> = [...names].flatMap(([name, group]) => {
      const start = from.get(name);
      return start === undefined
        ? []
        : [
            {
              from: start,
              to: group.element.getBoundingClientRect(),
              kind: "panel" as const,
            },
          ];
    });
    const side = space.api.groups.find((group) => group.api.location.type !== "grid");
    const sideFrom = from.get("sidebar");
    if (sideFrom !== undefined && side !== undefined && preset.sidebar !== null)
      growths.push({
        from: sideFrom,
        to: side.element.getBoundingClientRect(),
        kind: "sidebar",
      });
    host.changed();
    grow(space.element, growths);
    const shown = (panelsOf(space) ?? []).find(({ tabs }) => tabs.length > 0);
    const id = shown?.active ?? shown?.tabs[0]?.id;
    if (!auto && id !== undefined) host.focusTab(id);
  };

  const dropFirstOpenRuns = () =>
    host.spaces().forEach((space) => running.get(space.id)?.auto === true && drop(space));

  const stopFirstOpen = () => {
    pending = false;
    dropFirstOpenRuns();
    empty.refresh();
  };

  // The user's own action ends the first open at once, whatever its preset or the action's result: the
  // first open's preset stops, nothing waits for a later plugin list, and what is shown is saved.
  const endFirstOpen = () => {
    if (!pending) return;
    stopFirstOpen();
    host.changed();
  };

  const failed = (preset: ReadyPreset, auto: boolean) => {
    host.notice.show(`Could not set up ${preset.label}`, "Dismiss", () => {});
    if (auto) endFirstOpen();
  };

  // Lays preset out in the Space once its tabs are ready, unless something got there first. A person's
  // choice takes the place of the first open's preset while that waits; a second choice while one runs is
  // ignored.
  const choose = (
    space: Space,
    preset: ReadyPreset,
    from: ReadonlyMap<string, DOMRect>,
    auto = false,
  ) => {
    if (!auto) endFirstOpen();
    if (running.has(space.id)) return;
    const entry: Running = { fiber: undefined, auto };
    running.set(space.id, entry);
    const finish = () => running.get(space.id) === entry && running.delete(space.id);
    entry.fiber = host.run(
      Effect.scoped(
        Effect.flatMap(preset.tabs, (tabs) =>
          Effect.suspend(() =>
            finish() && host.spaces().includes(space)
              ? Effect.sync(() => applied(space, preset, tabs, from, auto))
              : Effect.interrupt,
          ),
        ),
      ).pipe(
        Effect.catch(() =>
          Effect.sync(() => {
            if (finish()) failed(preset, auto);
          }),
        ),
        Effect.onInterrupt(() => Effect.sync(() => void finish())),
      ),
    );
  };

  const addBlank = (from?: Space) => {
    endFirstOpen();
    const space = host.newSpace();
    space.blank = true;
    space.api.addGroup();
    if (from !== undefined) host.sidebars.copy(from, space);
    host.switchTo(space);
    return space;
  };

  const rows = (): ReadonlyArray<Row> => {
    const space = host.current();
    const sidebar = space !== undefined && sidebarOf(space) !== undefined && !space.sidebarHidden;
    const blank = { sidebar, panels: { panel: "main" } };
    return [
      {
        _tag: "Item",
        label: "Blank",
        picture: pictureOf(blank, areaOf(host.docks)),
        choose: () => addBlank(space),
      },
      ...ordered().map((preset): Row => {
        const picture = pictureOf(layoutOf(preset), areaOf(host.docks));
        let from = rectsOf(undefined);
        return {
          _tag: "Item",
          label: preset.label,
          picture,
          ...(preset.note === undefined ? {} : { note: preset.note }),
          press: () => {
            from = rectsOf(picture);
          },
          choose: () => choose(addBlank(), preset, from),
        };
      }),
    ];
  };

  return {
    watermark: empty.watermark,
    refresh: empty.refresh,
    begin: () => {
      pending = true;
    },
    addBlank,
    touched: endFirstOpen,
    drop,
    start,
    // The click on the + of a Panel: the components that listen for what the hook names, else the menu.
    ask: (space: Space, group: DockviewGroupPanel, anchor: HTMLElement) =>
      newTab.ask(space, group, () =>
        host.menu.show(anchor, (make) => start(space, groupIdOf(group), make)),
      ),
    // Follows what the new-tab hook names over these plugins until it is interrupted, so that a click on
    // the + uses the handlers given last.
    followNewTab: newTab.follow,
    // Follows what the first-open hook names over these plugins until it is interrupted: each change of a
    // plugin's handlers changes which preset an empty Panel lists first. While the first open is pending,
    // the last id named wins: another id stops the preset that is preparing, and each value settles it by
    // laying out the preset the hook names, or ending it with the blank page, or waiting for the next list.
    // Once it has ended, a value never lays a Space out.
    followFirstOpen: (plugins: ReadonlyArray<Plugin>) =>
      Stream.runForEach(firstOpenIn(plugins), (id) =>
        Effect.sync(() => {
          if (id !== named) {
            named = id;
            if (pending) dropFirstOpenRuns();
            empty.refresh();
          }
          const resolved = pending ? resolveFirstOpen(plugins, id) : undefined;
          const [space] = host.spaces();
          if (resolved === undefined || resolved._tag === "Waiting" || space === undefined) return;
          if (resolved._tag === "Blank") endFirstOpen();
          else choose(space, resolved.preset, rectsOf(undefined), true);
        }),
      ),
    readyOpeners,
    chevron: (anchor: HTMLElement) => host.menu.showRows(anchor, rows),
    offer: (plugins: ReadonlyArray<Plugin>) => {
      presets = presetsOf(plugins);
      empty.refresh();
    },
    offerOpeners: (next: ReadonlyArray<UiPlugin.Opener>) => {
      openers = next;
      empty.refresh();
    },
    // Called before each save: whether the first open still holds it back, which it does while the Spaces are
    // as it made them. Once they are not, the user has changed something, and the first open's own preset
    // stops.
    holdsSave: () => {
      if (!pending) return false;
      if (isPristine(host.spaces())) return true;
      stopFirstOpen();
      return false;
    },
  };
};
