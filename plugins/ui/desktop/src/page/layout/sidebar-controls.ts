import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { isMod } from "@usepico/ui/client";
import { element } from "@usepico/ui-page/element";
import type { Plugin } from "@usepico/ui-page/front-end";
import { type makeMenu, sidebarsOf } from "@usepico/ui-page/menu";
import { identityOf, type Tab } from "@usepico/ui-page/tab";
import { addSidebar, setSidebarShown, sidebarOf } from "./sidebar.ts";
import { type Space, tabOf } from "./space.ts";

const isShortcut = (event: KeyboardEvent) =>
  event.key.toLowerCase() === "b" &&
  isMod({ ctrl: event.ctrlKey, meta: event.metaKey }) &&
  event.ctrlKey !== event.metaKey &&
  !event.altKey &&
  !event.shiftKey;

// What the user picks and hides the Spaces' sidebars with: a button and a shortcut for the
// current Space, and the menu of each sidebar's name.
export const makeSidebarControls = ({
  spaces,
  current,
  menu,
  newId,
  changed,
}: {
  readonly spaces: () => ReadonlyArray<Space>;
  readonly current: () => Space | undefined;
  readonly menu: ReturnType<typeof makeMenu>;
  readonly newId: () => string;
  readonly changed: () => void;
}) =>
  Effect.gen(function* () {
    // Undefined until the window has its first plugin list, and until then a saved sidebar shows.
    let offered: ReadonlyArray<Tab> | undefined;
    const canShow = (space: Space) =>
      offered === undefined ? sidebarOf(space) !== undefined : offered.length > 0;

    const button = element("button", "pico-sidebar-toggle");
    button.setAttribute("aria-label", "Toggle sidebar");

    const refresh = () => {
      const tookFocus = spaces().map((space) =>
        setSidebarShown(space, canShow(space) && !space.sidebarHidden),
      );
      const space = current();
      if (space === undefined) return;
      const has = sidebarOf(space) !== undefined;
      button.hidden = !canShow(space);
      button.setAttribute("aria-pressed", String(has && !space.sidebarHidden));
      button.setAttribute("aria-haspopup", has ? "false" : "menu");
      const chip = document.querySelector<HTMLElement>('.pico-spaces [aria-pressed="true"]');
      if (tookFocus.includes(true)) (button.hidden ? chip : button)?.focus();
    };

    const setHidden = (space: Space, hidden: boolean) => {
      space.sidebarHidden = hidden;
      refresh();
      changed();
    };

    const choose = (space: Space, tab: Tab) => {
      const panel = sidebarOf(space);
      if (panel === undefined) addSidebar(space, newId(), tab);
      else {
        panel.api.updateParameters(tab);
        panel.api.setTitle(tab.feature);
      }
      setHidden(space, false);
    };

    const showMenu = (space: Space, anchor: HTMLElement) =>
      menu.showRows(anchor, () => {
        const panel = sidebarOf(space);
        const shown = panel === undefined ? undefined : Option.getOrUndefined(tabOf(panel));
        return (offered ?? []).map((tab) => ({
          _tag: "Item",
          label: tab.feature,
          checked: shown !== undefined && identityOf(shown) === identityOf(tab),
          choose: () => choose(space, tab),
        }));
      });

    const toggle = () => {
      const space = current();
      if (space === undefined || !canShow(space)) return;
      menu.hide();
      if (sidebarOf(space) === undefined) showMenu(space, button);
      else setHidden(space, !space.sidebarHidden);
    };
    button.addEventListener("click", toggle);
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const listening = new AbortController();
        document.addEventListener(
          "keydown",
          (event) => {
            if (!isShortcut(event)) return;
            event.preventDefault();
            toggle();
          },
          { signal: listening.signal },
        );
        return listening;
      }),
      (listening) => Effect.sync(() => listening.abort()),
    );

    return {
      button,
      showMenu,
      refresh,
      offer: (plugins: ReadonlyArray<Plugin>) => {
        offered = sidebarsOf(plugins);
        refresh();
      },
    };
  });
