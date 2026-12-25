import { element } from "@usepico/ui-page/element";
import { type Stack, topOf } from "./stack.ts";

const icon = (path: string) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  line.setAttribute("d", path);
  svg.append(line);
  return svg;
};

const button = (label: string, path: string) => {
  const made = element("button", "pico-bar-button");
  made.setAttribute("aria-label", label);
  made.append(icon(path));
  return made;
};

// The bar over the pages: the menu button and the way to the pairing page on home, a back button on every
// other page, and the title of the page in view.
export const makeBar = (
  header: HTMLElement,
  actions: {
    readonly back: () => void;
    readonly menu: (button: HTMLElement) => void;
    readonly pair: () => void;
  },
) => {
  const menu = button("Open a page", "M4 7h16M4 12h16M4 17h16");
  menu.setAttribute("aria-haspopup", "menu");
  menu.addEventListener("click", () => actions.menu(menu));
  const back = button("Back", "M15 5l-7 7 7 7");
  back.addEventListener("click", actions.back);
  const title = element("h1", "pico-bar-title");
  const pair = element("button", "pico-bar-button pico-bar-text", "Pair");
  pair.addEventListener("click", actions.pair);
  header.prepend(menu, back, title, pair);
  return {
    show: (stack: Stack) => {
      const atHome = stack.length === 1;
      menu.hidden = !atHome;
      back.hidden = atHome;
      pair.hidden = !atHome;
      title.textContent = atHome ? "Sessions" : (topOf(stack).tab.feature.split("/").at(-1) ?? "");
    },
  };
};
