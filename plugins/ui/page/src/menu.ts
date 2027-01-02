import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import type { UiPlugin } from "@usepico/ui/client";
import { element } from "./element.ts";
import { icon } from "./icons/icons.ts";
import { chooseFeatures } from "./service/chosen.ts";
import type { OfferedFeature, Plugin } from "./service/plugins.ts";
import type { Tab } from "./tab.ts";
import { nameOf } from "./titles.ts";

export type Row =
  | {
      readonly _tag: "Item";
      readonly label: string;
      // A line below the label, and a picture before it, which a layout's row gives.
      readonly note?: string;
      readonly picture?: HTMLElement;
      // Given for one of several choices, and true for the one in use.
      readonly checked?: boolean;
      // Stays in the menu, dimmed: choosing it does nothing and leaves the menu open.
      readonly disabled?: boolean;
      // Runs at the click while the menu is still shown, so a row can measure what it draws before choose.
      readonly press?: () => void;
      readonly choose: () => void;
    }
  | { readonly _tag: "Separator" }
  | {
      readonly _tag: "Note";
      readonly tone: "notice" | "problem" | "empty";
      readonly text: string;
    };

// The Features of a plugin's tabs or sidebars whose props decode from none, each as the tab that
// Layout.open opens with those props.
export const offeredTabs = (features: ReadonlyArray<OfferedFeature>): ReadonlyArray<Tab> =>
  features.flatMap((feature) =>
    Option.match(
      Option.flatMap(
        Schema.decodeOption(feature.props)({}),
        Schema.encodeUnknownOption(feature.props),
      ),
      {
        onNone: () => [],
        onSome: (props) => [{ feature: feature[Feature.TypeId].name, props }],
      },
    ),
  );

export const tabsOf = (plugins: ReadonlyArray<Plugin>): ReadonlyArray<Tab> =>
  plugins.flatMap((plugin) => (plugin._tag === "Loaded" ? offeredTabs(plugin.tabs) : []));

export const sidebarsOf = (plugins: ReadonlyArray<Plugin>): ReadonlyArray<Tab> =>
  plugins.flatMap((plugin) => (plugin._tag === "Loaded" ? offeredTabs(plugin.sidebars) : []));

export interface OfferedOpener extends UiPlugin.Opener {
  readonly plugin: string;
}

// What the + menu offers: the plugins, and their openers in plugin list order.
interface Offer {
  readonly plugins: ReadonlyArray<Plugin>;
  readonly openers: ReadonlyArray<OfferedOpener>;
}

// The openers of a plugin until they fail, which leaves the menu the entries of the others.
const openersOf = ({ plugin, openers, hold }: Extract<Plugin, { readonly _tag: "Loaded" }>) =>
  Stream.concat(Stream.succeed<Offer["openers"]>([]), openers).pipe(
    Stream.map((all) =>
      all.map(({ label, open }): OfferedOpener => ({
        plugin,
        label,
        open: (panel) =>
          Effect.tapDefect(
            Effect.scoped(Effect.flatMap(hold, (held) => (held ? open(panel) : Effect.interrupt))),
            (defect) => Effect.logWarning(`${plugin} could not open "${label}"`, defect),
          ),
      })),
    ),
    Stream.catchCause((cause) =>
      Stream.fromEffect(Effect.as(Effect.logWarning(`the openers of ${plugin} failed`, cause), [])),
    ),
  );

// The offer of each list, again after each change of its openers.
export const offersOf = <E, R>(lists: Stream.Stream<ReadonlyArray<Plugin>, E, R>) =>
  Stream.switchMap(lists, (plugins) =>
    Stream.zipLatestAll(
      ...plugins.flatMap((plugin) => (plugin._tag === "Loaded" ? [openersOf(plugin)] : [])),
      Stream.succeed<Offer["openers"]>([]),
    ).pipe(Stream.map((each): Offer => ({ plugins, openers: each.flat() }))),
  );

// What the window says about the Features it chose, then each opener, then each Feature a plugin offers
// as a tab, in plugin list order, and why a plugin whose ui module did not load offers none.
export const tabRows = (
  { plugins, openers }: Offer,
  choose: (open: UiPlugin.Opener["open"]) => void,
): ReadonlyArray<Row> => {
  const item = ({ label, open }: UiPlugin.Opener): Row => ({
    _tag: "Item",
    label,
    choose: () => choose(open),
  });
  const rows = [
    ...openers.map(item),
    ...plugins.flatMap((plugin): ReadonlyArray<Row> =>
      plugin._tag === "Broken"
        ? plugin.loading === "brief"
          ? []
          : [{ _tag: "Note", tone: "problem", text: plugin.problem }]
        : offeredTabs(plugin.tabs).map((tab) =>
            item({
              label: nameOf(plugins, tab.feature),
              open: () => Effect.succeed(tab),
            }),
          ),
    ),
  ];
  return [
    ...chooseFeatures(plugins).notices.map((text): Row => ({ _tag: "Note", tone: "notice", text })),
    ...(rows.length > 0
      ? rows
      : [{ _tag: "Note", tone: "empty", text: "Nothing to open" } as const]),
  ];
};

// Where a menu opens: below a button, or at a point such as a right click, given as a box.
export type Anchor = HTMLElement | Pick<DOMRect, "left" | "top" | "bottom">;

// The menu a shell opens Features from, or fills with rows of its own. An open menu follows the
// plugins as they change, keeping focus on the entry it was on, closes when it has no rows left,
// and stays inside the window: below its anchor, above it when there is no room below, or scrolled.
export const makeMenu = (parent: HTMLElement) => {
  const menu = element("div", "pico-menu");
  menu.dataset["testid"] = "ui-page/menu";
  menu.setAttribute("role", "menu");
  menu.popover = "auto";
  parent.append(menu);
  menu.addEventListener("keydown", (event) => {
    const items = [...menu.querySelectorAll("button")];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const target = (() => {
      switch (event.key) {
        case "ArrowDown":
          return items[(at + 1) % items.length];
        case "ArrowUp":
          return items[(at - 1 + items.length) % items.length];
        case "Home":
          return items[0];
        case "End":
          return items.at(-1);
        default:
          return undefined;
      }
    })();
    if (target === undefined) return;
    event.preventDefault();
    target.focus();
  });
  let offer: Offer = { plugins: [], openers: [] };
  let rowsOf: (offer: Offer) => ReadonlyArray<Row> = () => [];
  let anchor: Anchor | undefined;
  const margin = 4;
  const place = () => {
    if (anchor === undefined || !menu.matches(":popover-open")) return;
    menu.style.left = "0px";
    menu.style.top = "0px";
    const at = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor;
    const { offsetWidth: width, offsetHeight: height } = menu;
    const below = at.bottom + 2;
    const above = at.top - 2 - height;
    menu.style.left = `${Math.max(margin, Math.min(at.left, innerWidth - width - margin))}px`;
    menu.style.top = `${
      below + height <= innerHeight - margin
        ? below
        : above >= margin
          ? above
          : Math.max(margin, innerHeight - height - margin)
    }px`;
  };
  const drawn = (row: Row) => {
    switch (row._tag) {
      case "Note":
        return element("p", `pico-menu-${row.tone}`, row.text);
      case "Separator": {
        const line = element("hr", "pico-menu-separator");
        line.setAttribute("role", "separator");
        return line;
      }
      case "Item": {
        const item = element("button", "pico-menu-item");
        if (row.picture === undefined) item.textContent = row.label;
        else {
          const text = element("span", "pico-menu-text");
          text.append(element("span", "pico-menu-label", row.label));
          if (row.note !== undefined) text.append(element("span", "pico-menu-note", row.note));
          item.append(row.picture, text);
        }
        item.setAttribute("role", row.checked === undefined ? "menuitem" : "menuitemradio");
        if (row.checked !== undefined) item.setAttribute("aria-checked", String(row.checked));
        if (row.checked === true) item.append(icon("check"));
        if (row.disabled === true) item.setAttribute("aria-disabled", "true");
        item.addEventListener("click", () => {
          if (row.disabled === true) return;
          row.press?.();
          menu.hidePopover();
          row.choose();
        });
        return item;
      }
    }
  };
  const render = () => {
    const focused = menu.contains(document.activeElement) ? document.activeElement : null;
    const rows = rowsOf(offer);
    if (rows.length === 0 && anchor !== undefined) menu.hidePopover();
    menu.replaceChildren(...rows.map(drawn));
    place();
    if (focused !== null) {
      const items = [...menu.querySelectorAll("button")];
      (items.find((item) => item.textContent === focused.textContent) ?? items[0])?.focus();
    }
  };
  const open = (button: Anchor, rows: typeof rowsOf) => {
    rowsOf = rows;
    anchor = button;
    if (!menu.matches(":popover-open")) menu.showPopover();
    render();
    menu.querySelector("button")?.focus();
  };
  return {
    update: (next: Offer) => {
      offer = next;
      render();
    },
    show: (button: HTMLElement, chosen: (open: UiPlugin.Opener["open"]) => void) =>
      open(button, (offered) => tabRows(offered, chosen)),
    showRows: (button: Anchor, rows: () => ReadonlyArray<Row>) => open(button, rows),
    hide: () => menu.hidePopover(),
    isOpenOn: (button: HTMLElement) => anchor === button && menu.matches(":popover-open"),
  };
};
