import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { element } from "./element.ts";
import { chooseFeatures } from "./service/chosen.ts";
import type { OfferedFeature, Plugin } from "./service/plugins.ts";
import type { Tab } from "./tab.ts";

export type Row =
  | { readonly _tag: "Item"; readonly label: string; readonly choose: () => void }
  // One of several, of which the checked one is in use.
  | {
      readonly _tag: "Choice";
      readonly label: string;
      readonly checked: boolean;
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
const offered = (features: ReadonlyArray<OfferedFeature>): ReadonlyArray<Tab> =>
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

export const sidebarsOf = (plugins: ReadonlyArray<Plugin>): ReadonlyArray<Tab> =>
  plugins.flatMap((plugin) => (plugin._tag === "Loaded" ? offered(plugin.sidebars) : []));

// What the window says about the Features it chose, then each Feature a plugin offers as a tab, in
// plugin list order, and why a plugin whose ui module did not load offers none.
const tabRows = (
  plugins: ReadonlyArray<Plugin>,
  choose: (feature: string, props: unknown) => void,
): ReadonlyArray<Row> => {
  const rows = plugins.flatMap((plugin): ReadonlyArray<Row> =>
    plugin._tag === "Broken"
      ? [{ _tag: "Note", tone: "problem", text: plugin.problem }]
      : offered(plugin.tabs).map(({ feature, props }) => ({
          _tag: "Item",
          label: feature,
          choose: () => choose(feature, props),
        })),
  );
  return [
    ...chooseFeatures(plugins).notices.map((text): Row => ({ _tag: "Note", tone: "notice", text })),
    ...(rows.length > 0
      ? rows
      : [{ _tag: "Note", tone: "empty", text: "Nothing to open" } as const]),
  ];
};

// The menu a shell opens Features from, or fills with rows of its own. An open menu follows the
// plugins as they change, keeping focus on the entry it was on, closes when it has no rows left, and
// stays inside the window: below its button, above it when there is no room below, or scrolled.
export const makeMenu = (parent: HTMLElement) => {
  const menu = element("div", "pico-menu");
  menu.setAttribute("role", "menu");
  menu.popover = "auto";
  parent.append(menu);
  let plugins: ReadonlyArray<Plugin> = [];
  let rowsOf: (plugins: ReadonlyArray<Plugin>) => ReadonlyArray<Row> = () => [];
  let anchor: HTMLElement | undefined;
  const margin = 4;
  const place = () => {
    if (anchor === undefined || !menu.matches(":popover-open")) return;
    menu.style.left = "0px";
    menu.style.top = "0px";
    const at = anchor.getBoundingClientRect();
    const { width, height } = menu.getBoundingClientRect();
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
        const line = element("div", "pico-menu-separator");
        line.setAttribute("role", "separator");
        return line;
      }
      case "Item":
      case "Choice": {
        const item = element("button", "pico-menu-item", row.label);
        item.setAttribute("role", row._tag === "Item" ? "menuitem" : "menuitemradio");
        if (row._tag === "Choice") item.setAttribute("aria-checked", String(row.checked));
        item.addEventListener("click", () => {
          menu.hidePopover();
          row.choose();
        });
        return item;
      }
    }
  };
  const render = () => {
    const focused = menu.contains(document.activeElement) ? document.activeElement : null;
    const rows = rowsOf(plugins);
    if (rows.length === 0 && anchor !== undefined) menu.hidePopover();
    menu.replaceChildren(...rows.map(drawn));
    place();
    if (focused !== null) {
      const items = [...menu.querySelectorAll("button")];
      (items.find((item) => item.textContent === focused.textContent) ?? items[0])?.focus();
    }
  };
  const open = (button: HTMLElement, rows: typeof rowsOf) => {
    rowsOf = rows;
    anchor = button;
    menu.showPopover();
    render();
    menu.querySelector("button")?.focus();
  };
  return {
    update: (list: ReadonlyArray<Plugin>) => {
      plugins = list;
      render();
    },
    show: (button: HTMLElement, chosen: (feature: string, props: unknown) => void) =>
      open(button, (list) => tabRows(list, chosen)),
    showRows: (button: HTMLElement, rows: () => ReadonlyArray<Row>) => open(button, rows),
    hide: () => menu.hidePopover(),
  };
};
