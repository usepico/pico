import { element } from "@usepico/ui-page/element";

export interface Growth {
  readonly from: DOMRect;
  readonly to: DOMRect;
  readonly kind: "panel" | "sidebar";
}

const duration = 460;

const rectOf = ({ left, top, width, height }: DOMRect) => ({
  left: `${left}px`,
  top: `${top}px`,
  width: `${width}px`,
  height: `${height}px`,
});

// Grows each box from where its picture was to the Panel or sidebar that took its place, while the layout
// waits out of sight under them, and then shows the layout. A person who asks for less motion sees it at once.
export const grow = (dock: HTMLElement, growths: ReadonlyArray<Growth>) => {
  if (growths.length === 0 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const boxes = growths.map(({ from, kind }) => {
    const box = element("i", `pico-grow pico-grow-${kind}`);
    Object.assign(box.style, rectOf(from));
    return box;
  });
  if (boxes.some((box) => typeof box.animate !== "function")) return;
  dock.style.opacity = "0";
  document.body.append(...boxes);
  const done = boxes.map(
    (box, at) =>
      box.animate(
        [rectOf(growths[at]?.from ?? new DOMRect()), rectOf(growths[at]?.to ?? new DOMRect())],
        {
          duration,
          easing: "cubic-bezier(0.32, 0.72, 0, 1)",
          fill: "forwards",
        },
      ).finished,
  );
  void Promise.allSettled(done).then(() => {
    dock.style.opacity = "";
    for (const box of boxes) box.remove();
  });
};
