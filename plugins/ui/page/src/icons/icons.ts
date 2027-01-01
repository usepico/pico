import { type Drawing, type IconName, Icons } from "@usepico/ui/client";

type Drawings = typeof Icons.defaults;

const symbolId = (name: string) => `pico-icon-${name}`;

const svgNamespace = "http://www.w3.org/2000/svg";

const makePath = (d: string, drawing: Drawing) => {
  const path = document.createElementNS(svgNamespace, "path");
  path.setAttribute("d", d);
  if (drawing.paint === "fill") {
    path.setAttribute("fill", "currentColor");
    path.setAttribute("stroke", "none");
  }
  return path;
};

const makeSymbol = (name: string, drawing: Drawing) => {
  const symbol = document.createElementNS(svgNamespace, "symbol");
  symbol.id = symbolId(name);
  symbol.setAttribute("viewBox", drawing.paint === "fill" ? drawing.viewBox : "0 0 24 24");
  symbol.replaceChildren(...drawing.paths.map((d) => makePath(d, drawing)));
  return symbol;
};

const spriteOf = (): Element => {
  const found = document.getElementById("pico-icons");
  if (found !== null) return found;
  const sprite = document.createElementNS(svgNamespace, "svg");
  sprite.id = "pico-icons";
  sprite.setAttribute("aria-hidden", "true");
  sprite.style.display = "none";
  document.body.prepend(sprite);
  return sprite;
};

export const writeIcons = (icons: Drawings) => {
  const sprite = spriteOf();
  const old = new Map([...sprite.children].map((symbol) => [symbol.id, symbol]));
  const ids = new Set(Object.keys(icons).map(symbolId));
  for (const [id, symbol] of old) if (!ids.has(id)) symbol.remove();
  for (const [name, drawing] of Object.entries(icons)) {
    const next = makeSymbol(name, drawing);
    const was = old.get(next.id);
    if (was === undefined) sprite.append(next);
    else {
      was.setAttribute("viewBox", next.getAttribute("viewBox") ?? "0 0 24 24");
      was.replaceChildren(...next.children);
    }
  }
};

export const icon = (name: IconName): SVGSVGElement => {
  const svg = document.createElementNS(svgNamespace, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "pico-icon pico-window-icon");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(svgNamespace, "use");
  use.setAttribute("href", `#${symbolId(name)}`);
  svg.append(use);
  return svg;
};
