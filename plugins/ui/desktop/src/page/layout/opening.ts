import type { AddPanelPositionOptions, IDockviewPanel } from "dockview";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { OpenRequest } from "@usepico/ui-page/front-end";
import type { TabRoots } from "@usepico/ui-page/roots";
import { identityOf, type Tab } from "@usepico/ui-page/tab";
import { focusOpened, focusShown } from "./focus.ts";
import { callerOf, decide, localPanel } from "./open.ts";
import { panelsOf, type Space, tabOf } from "./space.ts";

// What carries a tab to a Space, and what carries out a Layout.open request in one. addTab gets a
// tab's panel, and a panel that is moved keeps its id and with it its content.
export const makeOpening = ({
  spaces,
  current,
  spaceOfTab,
  held,
  roots,
  titles,
  run,
  save,
  addTab,
  newSpace,
  switchTo,
  quietly,
}: {
  readonly spaces: () => ReadonlyArray<Space>;
  readonly current: () => Space | undefined;
  readonly spaceOfTab: (id: string) => Space | undefined;
  readonly held: (id: string) => boolean;
  readonly roots: TabRoots;
  readonly titles: {
    readonly show: (id: string, tab: Tab) => void;
    readonly keepOnly: (live: (id: string) => boolean) => void;
  };
  readonly run: (effect: Effect.Effect<unknown>) => unknown;
  readonly save: () => void;
  readonly addTab: (
    space: Space,
    tab: Tab,
    position?: AddPanelPositionOptions,
    moved?: { readonly id: string; readonly title: string | undefined },
  ) => IDockviewPanel;
  readonly newSpace: () => Space;
  readonly switchTo: (space: Space) => void;
  readonly quietly: (f: () => void) => void;
}) => {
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
    const target = to === "new" ? newSpace() : spaces().find((space) => space.id === to.space);
    if (target === undefined) return;
    quietly(() => source.api.removePanel(panel));
    const into = panelsOf(target)?.[0].id;
    addTab(target, tab, into === undefined ? undefined : { referenceGroup: into }, panel);
    switchTo(target);
  };

  const focusTab = (id: string, pull: boolean) => {
    const content = roots.elementOf(id);
    const title = () =>
      spaceOfTab(id)?.element.querySelector<HTMLElement>(`.dv-tab[data-tab-panel-id="${id}"]`) ??
      null;
    run(pull ? focusShown(content, title, true) : focusOpened(content));
  };

  const open = (space: Space, request: OpenRequest) =>
    Effect.gen(function* () {
      const tab: Tab = { feature: request.feature, props: request.props };
      const panels = panelsOf(space);
      if (panels === undefined) return;
      if (request.where === "reveal" || space !== current()) switchTo(space);
      const decision = decide(panels, {
        feature: tab.feature,
        identity: identityOf(tab),
        where: request.where,
        caller: callerOf(panels, request.caller, request.from && identityOf(request.from)),
        into: localPanel({ id: space.id, panels }, request.into),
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
        if (id === undefined) return;
        if (request.at !== undefined) roots.arrive(id, request.at);
        focusTab(id, request.focus === true || request.where === "reveal");
      }),
      Effect.catchCause((cause) => Effect.logWarning(`could not open ${request.feature}`, cause)),
    );
  // A tab's content leaves with the last Space that holds it; a tab moved between Spaces is held
  // again by the time this runs.
  const dropClosedTabs = () =>
    run(
      Effect.andThen(
        Effect.yieldNow,
        Effect.suspend(() => {
          const live = (id: string) => spaceOfTab(id) !== undefined || held(id);
          titles.keepOnly(live);
          return roots.keepOnly(live);
        }),
      ),
    );

  return { moveTab, open, dropClosedTabs, focusTab };
};
