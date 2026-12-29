import { element } from "@usepico/ui-page/element";
import type { ReadyPreset } from "@usepico/ui-page/front-end";
import { type Box, previewOf } from "./boxes.ts";

// What a picture or an outline draws of a layout: whether it has a sidebar, and its Panels.
export interface Layout {
  readonly sidebar: boolean;
  readonly panels: ReadyPreset["panels"];
}

export const layoutOf = ({ sidebar, panels }: Pick<ReadyPreset, "sidebar" | "panels">): Layout => ({
  sidebar: sidebar !== null,
  panels,
});

export interface Size {
  readonly width: number;
  readonly height: number;
}

const fallbackSize: Size = { width: 1280, height: 800 };

// The size of the area the Spaces fill, or a typical window's while the page has none yet.
export const areaOf = (docks: HTMLElement): Size => ({
  width: docks.clientWidth || fallbackSize.width,
  height: docks.clientHeight || fallbackSize.height,
});

// A box as percentages of the area, so a picture of any size shows the proportions the Space will have.
const place = (box: Box, size: Size) => {
  const part = (value: number, of: number) => `${of === 0 ? 0 : (value / of) * 100}%`;
  return `left:${part(box.x, size.width)};top:${part(
    box.y,
    size.height,
  )};width:${part(box.width, size.width)};height:${part(box.height, size.height)}`;
};

// A small picture of a layout: the sidebar and each Panel as a box, inset from the picture's rounded frame. It runs nothing of the preset, so
// drawing it, hovering it or focusing it starts nothing.
export const pictureOf = (layout: Layout, size: Size) => {
  const picture = element("span", "pico-picture");
  picture.setAttribute("aria-hidden", "true");
  picture.style.aspectRatio = `${size.width} / ${size.height}`;
  const { sidebar, panels } = previewOf(layout, size);
  const frame = element("span", "pico-picture-frame");
  if (sidebar !== null) {
    const side = element("i", "pico-picture-sidebar");
    side.style.cssText = place(sidebar, size);
    frame.append(side);
  }
  for (const [name, box] of panels) {
    const panel = element("i", "pico-picture-panel");
    panel.dataset["panel"] = name;
    panel.style.cssText = place(box, size);
    frame.append(panel);
  }
  picture.append(frame);
  return picture;
};

// The Panels of a layout drawn over the area they will fill, which the pointer passes through.
export const outlineOf = (layout: Layout, size: Size) => {
  const outline = element("div", "pico-outline");
  outline.setAttribute("aria-hidden", "true");
  const { panels } = previewOf(layout, size);
  for (const [name, { x, y, width, height }] of panels) {
    const box = element("i", "pico-outline-panel");
    box.dataset["panel"] = name;
    box.style.cssText = `left:${x}px;top:${y}px;width:${width}px;height:${height}px`;
    outline.append(box);
  }
  return outline;
};
