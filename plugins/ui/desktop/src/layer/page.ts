// @effect-diagnostics globalTimers:off
import { markElement, markStyles } from "@usepico/host-mark";
import { moveByKeys } from "@usepico/ui-page/menu-keys";
import { askHostId } from "./host-id.ts";
import { nameMax } from "./name-width.ts";
import {
  colorTokens,
  type HostRow,
  layerBridge,
  type LayerBridge,
  type LayerState,
} from "./bridge.ts";

const bridge = Reflect.get(globalThis, layerBridge) as LayerBridge;

const svg = (path: string, size: number, label?: string) => {
  const made = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  made.setAttribute("viewBox", "0 0 16 16");
  made.setAttribute("width", String(size));
  made.setAttribute("height", String(size));
  if (label === undefined) made.setAttribute("aria-hidden", "true");
  else {
    made.setAttribute("role", "img");
    made.setAttribute("aria-label", label);
  }
  const drawn = document.createElementNS("http://www.w3.org/2000/svg", "path");
  drawn.setAttribute("d", path);
  drawn.setAttribute("fill", "none");
  drawn.setAttribute("stroke", "currentColor");
  drawn.setAttribute("stroke-width", "1.6");
  drawn.setAttribute("stroke-linecap", "round");
  drawn.setAttribute("stroke-linejoin", "round");
  made.append(drawn);
  return made;
};
const chevron = () => svg("M4 6l4 4 4-4", 13);
const warning = (label?: string) => svg("M8 2.5l6 10.5H2zM8 6.8v3M8 11.6v.1", 14, label);

const element = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
) => {
  const made = document.createElement(tag);
  made.className = className;
  if (text !== undefined) made.textContent = text;
  return made;
};

// A name is the computer's, and the folder of a home that is not the default one after a slash. The computer's part
// is cut first, and the folder only when it alone is too long.
const nameOf = (name: string) => {
  const slash = name.lastIndexOf("/");
  const name_ = element("span", "name");
  if (slash <= 0) name_.append(element("span", "computer", name));
  else
    name_.append(
      element("span", "computer", name.slice(0, slash)),
      element("span", "folder", name.slice(slash)),
    );
  return name_;
};

// The gap between what the app draws at the start of the strip and what the page draws after it.
const gap = 8;

const keyLabel = (platform: string, position: number) =>
  platform === "darwin" ? `\u2303${position}` : `Alt+${position}`;

const root = document.documentElement;
const strip = element("div", "strip");
const button = element("button", "hosts-button");
button.type = "button";
button.setAttribute("aria-haspopup", "menu");
button.setAttribute("aria-expanded", "false");
const menu = element("div", "pico-menu");
menu.setAttribute("role", "menu");
menu.popover = "auto";
moveByKeys(menu);
document.body.append(strip, button, menu);
const style = document.createElement("style");
style.textContent = markStyles;
document.head.append(style);

let state: LayerState | undefined;
let pressedWhileOpen = false;
let announcedProblem = false;
// The hosts already asked who they are: each is asked once for a start of the app.
const asked = new Set<string>();

const isOpen = () => menu.matches(":popover-open");

const rowOf = (host: HostRow, position: number, current: boolean, platform: string) => {
  const row = element("button", "pico-menu-item");
  row.type = "button";
  row.setAttribute("role", "menuitemradio");
  row.setAttribute("aria-checked", String(current));
  row.dataset["key"] = host.key;
  row.dataset["testid"] = "ui/desktop/host-row";
  const icon = element("span", "pico-menu-icon");
  icon.append(markElement(document, host.hostId, "16px"));
  const label = element("span", "pico-menu-name", host.name);
  row.append(icon, label);
  if (position <= 9) row.append(element("span", "pico-menu-key", keyLabel(platform, position)));
  row.addEventListener("click", () => void choose(host.key));
  return row;
};

const choose = async (key: string) => {
  menu.hidePopover();
  // The view has shrunk again before the other page shows.
  await bridge.opening(false);
  await bridge.choose(key);
};

const drawButtonAndMenu = (next: LayerState) => {
  const host = next.hosts.find(({ key }) => key === next.current);
  const tooltip = next.platform === "darwin" ? "Control+0" : "Alt+0";
  button.title = `Hosts (${tooltip})`;
  // With no host to name, and no problem to report, there is nothing to press.
  button.hidden = host === undefined && next.problem === null;
  button.replaceChildren();
  if (next.problem !== null) {
    button.append(warning(), element("span", "name", "Hosts unreadable"), chevron());
    button.setAttribute("aria-label", "Hosts unreadable");
  } else {
    button.append(markElement(document, host?.hostId ?? null, "16px"));
    if (host !== undefined) button.append(nameOf(host.name));
    if (next.saveFailure !== null) button.append(warning());
    button.append(chevron());
    const label =
      host === undefined
        ? "Hosts"
        : next.saveFailure === null
          ? host.name
          : `${host.name}, the hosts could not be saved`;
    button.setAttribute("aria-label", label);
  }
  const focused =
    document.activeElement instanceof HTMLElement
      ? document.activeElement.dataset["key"]
      : undefined;
  menu.replaceChildren();
  if (next.problem !== null) menu.append(element("p", "pico-menu-problem", next.problem));
  next.hosts.forEach((each, at) =>
    menu.append(rowOf(each, at + 1, each.key === next.current, next.platform)),
  );
  if (next.saveFailure !== null) menu.append(element("p", "pico-menu-problem", next.saveFailure));
  if (isOpen() && focused !== undefined)
    menu.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus();
};

let drawn = "";

const render = (next: LayerState) => {
  const previous = state;
  state = next;
  const widest = nameMax(next.windowWidth);
  root.style.setProperty("--name-max", `${widest}px`);
  button.classList.toggle("icon-only", widest === 0);
  for (const token of colorTokens) {
    const color = next.colors?.[token];
    if (color === undefined) root.style.removeProperty(`--${token}`);
    else root.style.setProperty(`--${token}`, `rgb(${color[0]} ${color[1]} ${color[2]})`);
  }
  strip.hidden = !next.strip;
  for (const endpoint of next.endpoints) {
    if (asked.has(endpoint.key)) continue;
    asked.add(endpoint.key);
    void askHostId(endpoint).then((id) =>
      id === undefined ? undefined : bridge.hostId(endpoint.key, id),
    );
  }
  // The button and the menu are drawn again only when what they show changed: a press that lands while they are drawn
  // again is lost.
  const shown = JSON.stringify([
    next.hosts,
    next.current,
    next.problem,
    next.saveFailure,
    next.platform,
  ]);
  if (shown !== drawn) {
    drawn = shown;
    drawButtonAndMenu(next);
  }
  if (previous === undefined && next.problem !== null && !announcedProblem) {
    announcedProblem = true;
    void open(false);
  }
  report();
};

let reported = "";
// What the page says of how far its name reaches: where the button ends and the gap after it, and the same less
// where the button starts, which is the room the shown page leaves.
const report = () =>
  setTimeout(() => {
    const box = button.getBoundingClientRect();
    const size = button.hidden
      ? { right: 0, room: 0 }
      : { right: Math.ceil(box.right + gap), room: Math.ceil(box.width + gap) };
    const said = `${size.right}:${size.room}`;
    if (said === reported) return;
    reported = said;
    void bridge.size(size);
  }, 0);

const open = async (focusRow: boolean) => {
  if (state === undefined || isOpen()) return;
  await bridge.opening(true);
  menu.showPopover();
  button.setAttribute("aria-expanded", "true");
  const box = button.getBoundingClientRect();
  menu.style.left = `${box.left}px`;
  menu.style.top = `${box.bottom + 4}px`;
  if (focusRow)
    (
      menu.querySelector<HTMLElement>('[aria-checked="true"]') ??
      menu.querySelector<HTMLElement>("button")
    )?.focus();
};

menu.addEventListener("toggle", (event) => {
  if ((event as ToggleEvent).newState !== "closed") return;
  button.setAttribute("aria-expanded", "false");
  void bridge.opening(false);
});

// A press on the button while the menu is open first closes the menu as a press elsewhere does, and must not open it again.
button.addEventListener("pointerdown", () => {
  pressedWhileOpen = isOpen();
});
button.addEventListener("click", () => {
  if (pressedWhileOpen) {
    pressedWhileOpen = false;
    return;
  }
  void open(true);
});
button.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown") {
    event.preventDefault();
    void open(true);
  }
});

bridge.onMenu((command) => {
  if (command === "open" || (command === "toggle" && !isOpen())) void open(true);
  else if (isOpen()) menu.hidePopover();
});
new ResizeObserver(report).observe(button);
bridge.onChange(render);
void bridge.state().then(render);
