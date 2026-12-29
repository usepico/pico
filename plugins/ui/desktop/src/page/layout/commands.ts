import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { UiPlugin } from "@usepico/ui/client";
import type { TabRoots } from "@usepico/ui-page/roots";
import { ShellCommands } from "@usepico/ui-page/front-end";
import { bridge } from "../../bridge.ts";
import type { makeReopen } from "./closed/reopen.ts";
import type { makeRecent } from "./recent/switcher.ts";
import { focusShown } from "./focus.ts";
import type { makeContextMenus } from "./menus.ts";
import {
  closePanel,
  addButtonOf,
  openTabCommand,
  panelsOf,
  reopenCommand,
  type Space,
} from "./space.ts";

const closeWindow = Effect.suspend(() => {
  const exposed: unknown = Reflect.get(globalThis, bridge);
  const close = Predicate.hasProperty(exposed, "closeWindow") ? exposed.closeWindow : undefined;
  if (typeof close !== "function") return Effect.void;
  return Effect.tryPromise({
    try: () => Promise.resolve(close.call(exposed)),
    catch: (error) =>
      new UiPlugin.CommandFailed({ message: `could not close the window: ${String(error)}` }),
  });
});

const command = (id: string, label: string, act: () => void): UiPlugin.Ready => ({
  plugin: "pico/ui",
  id,
  label,
  run: Effect.sync(act),
});

// The commands that close, open, show and reopen tabs of the Panel in use, the most recently focused
// one of the current Space, that switch between recently used tabs, and that close the window.
const makeLayoutCommands = ({
  spaces,
  current,
  closeSpace,
  menus,
  reopening,
  recent,
  roots,
  run,
}: {
  readonly spaces: () => ReadonlyArray<Space>;
  readonly current: () => Space | undefined;
  readonly closeSpace: (id: string) => void;
  readonly menus: ReturnType<typeof makeContextMenus>;
  readonly reopening: Effect.Success<ReturnType<typeof makeReopen>>;
  readonly recent: Pick<Effect.Success<ReturnType<typeof makeRecent>>, "step">;
  readonly roots: TabRoots;
  readonly run: (effect: Effect.Effect<unknown>) => unknown;
}): ReadonlyArray<UiPlugin.Ready> => {
  const inUse = () => {
    const space = current();
    const panel = space === undefined ? undefined : panelsOf(space)?.[0];
    const group =
      panel === undefined ? undefined : space?.api.groups.find(({ id }) => id === panel.id);
    return space === undefined || panel === undefined || group === undefined
      ? undefined
      : { space, panel, group };
  };

  const shutWindow: UiPlugin.Ready = {
    plugin: "pico/ui",
    id: "pico/ui/close-window",
    label: "Close window",
    run: closeWindow,
  };

  // Closes the tab shown in the Panel in use, else that Panel, else the Space, and answers whether the
  // window is all that is left to close.
  const closeInUse = () => {
    const use = inUse();
    if (use?.panel.active !== undefined) menus.closeTab(use.panel.active);
    else if (use === undefined || !closePanel(use.space, use.group)) {
      const space = current();
      if (space === undefined || spaces().length < 2) return true;
      closeSpace(space.id);
    }
    return false;
  };

  const focusTab = (space: Space, id: string) =>
    run(
      focusShown(roots.elementOf(id), () =>
        space.element.querySelector<HTMLElement>(`.dv-tab[data-tab-panel-id="${id}"]`),
      ),
    );

  const focusInUse = () => {
    const use = inUse();
    if (use?.panel.active !== undefined) focusTab(use.space, use.panel.active);
  };

  const goTo = (n: number) =>
    command(`pico/ui/go-to-tab-${n}`, "Go to tab", () => {
      const use = inUse();
      const tabs = use?.panel.tabs ?? [];
      const tab = n === 9 ? tabs.at(-1) : tabs[n - 1];
      if (use === undefined || tab === undefined) return;
      use.space.api.getPanel(tab.id)?.api.setActive();
      focusTab(use.space, tab.id);
    });

  return [
    {
      plugin: "pico/ui",
      id: "pico/ui/close-tab",
      label: "Close tab",
      run: Effect.suspend(() => {
        if (closeInUse()) return shutWindow.run;
        focusInUse();
        return Effect.void;
      }),
    },
    shutWindow,
    command(openTabCommand, "Open a tab", () => {
      const use = inUse();
      if (use !== undefined) addButtonOf(use.group)?.click();
    }),
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(goTo),
    command("pico/ui/next-recent-tab", "Next recent tab", () => recent.step(1)),
    command("pico/ui/previous-recent-tab", "Previous recent tab", () => recent.step(-1)),
    command(reopenCommand, "Reopen closed", () => reopening.reopenNewest(focusTab)),
  ];
};

// Offers the window's commands to the plugins that bind keys to them: those of the sidebars and these.
export const offerLayoutCommands = ({
  sidebars,
  ...layout
}: { readonly sidebars: ReadonlyArray<UiPlugin.Ready> } & Parameters<
  typeof makeLayoutCommands
>[0]) =>
  Effect.gen(function* () {
    yield* SubscriptionRef.set(yield* ShellCommands, [...sidebars, ...makeLayoutCommands(layout)]);
  });
