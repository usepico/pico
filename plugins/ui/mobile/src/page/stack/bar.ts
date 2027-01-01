import { markElement } from "@usepico/host-mark";
import type { IconName } from "@usepico/ui/client";
import { element } from "@usepico/ui-page/element";
import { icon } from "@usepico/ui-page/icons";
import type { Stack } from "./stack.ts";

const button = (label: string, name: IconName) => {
  const made = element("button", "pico-bar-button");
  made.setAttribute("aria-label", label);
  made.append(icon(name));
  return made;
};

// The bar over the pages: the menu button on home, a back button on every other page, the way to the app's hosts on every
// page, and the title of the page in view, with a dot after it while the page has unsaved changes.
export const makeBar = (
  header: HTMLElement,
  actions: {
    readonly back: () => void;
    readonly menu: (button: HTMLElement) => void;
    readonly hosts: () => void;
  },
) => {
  const menu = button("Open a page", "menu");
  menu.setAttribute("aria-haspopup", "menu");
  menu.addEventListener("click", () => actions.menu(menu));
  const back = button("Back", "chevron-left");
  back.addEventListener("click", actions.back);
  back.hidden = true;
  const heading = element("h1", "pico-bar-title");
  const name = element("span", "pico-bar-name");
  const whose = element("small", "pico-bar-host");
  whose.hidden = true;
  const dot = element("span", "pico-bar-dot");
  dot.setAttribute("role", "img");
  dot.setAttribute("aria-label", "Unsaved changes");
  heading.append(name, dot, whose);
  const hosts = element("button", "pico-bar-button pico-bar-text", "Hosts");
  hosts.hidden = true;
  hosts.addEventListener("click", actions.hosts);
  header.prepend(menu, back, heading, hosts);
  let atHome = true;
  let self:
    | { readonly name: string; readonly hostId: string; readonly othersNeedYou?: number }
    | undefined;
  const count = element("span", "pico-back-count");
  count.setAttribute("aria-hidden", "true");
  count.hidden = true;
  back.append(count);
  const drawHost = () => {
    whose.replaceChildren(
      ...(self === undefined ? [] : [markElement(document, self.hostId, "12px"), self.name]),
    );
    whose.hidden = self === undefined || atHome;
    const others = Math.min(Math.max(Math.trunc(self?.othersNeedYou ?? 0), 0), 9999);
    count.hidden = others === 0;
    count.textContent = others === 0 ? "" : others > 99 ? "99+" : String(others);
    back.setAttribute(
      "aria-label",
      others === 0
        ? "Back"
        : `Back. ${others === 1 ? "1 session needs" : `${others} sessions need`} you on other hosts`,
    );
  };
  return {
    // The host this page is for, as the user named it: shown under the title on every page but home, where the app's bar
    // names it.
    host: (next: typeof self) => {
      self = next;
      drawHost();
    },
    // The Hosts button goes when the app has a bar of its own.
    hostsButton: (visible: boolean) => {
      hosts.hidden = !visible;
    },
    show: (stack: Stack, title: string, unsaved: boolean) => {
      atHome = stack.length === 1;
      drawHost();
      menu.hidden = !atHome;
      back.hidden = atHome;
      name.textContent = atHome ? "Sessions" : title;
      heading.toggleAttribute("data-unsaved", unsaved);
    },
  };
};
