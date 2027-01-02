const DURATION = 280;
const EASING = "cubic-bezier(0.32, 0.72, 0, 1)";

// How far a running glide has moved the icon from its place in the layout.
const shifted = (icon: Element) => {
  const numbers = /^matrix\(([^)]*)\)$/u
    .exec(getComputedStyle(icon).transform)?.[1]
    ?.split(",")
    .map(Number);
  return { x: numbers?.[4] ?? 0, y: numbers?.[5] ?? 0 };
};

// Glides each host's icon in the bar from where it is seen to where a render put it. A render that moves no icon leaves the
// glides running, and an icon that moves again starts from where it is seen. Not with Reduce Motion.
export const glideIcons = (root: HTMLElement) => {
  // The glide of each icon, apart from the other animations of it: a running host's icon breathes while it moves.
  const glides = new WeakMap<Element, Animation>();
  let places = new Map<string, { x: number; y: number }>();
  new MutationObserver(() => {
    const bar = root.querySelector(".pico-hbar");
    if (bar === null) return;
    const origin = bar.getBoundingClientRect();
    const now = new Map<string, { x: number; y: number }>();
    const moves: Array<{
      icon: SVGElement;
      from: { x: number; y: number };
      to: { x: number; y: number };
    }> = [];
    for (const icon of bar.querySelectorAll<SVGElement>("[data-host]")) {
      const box = icon.getBoundingClientRect();
      const offset = shifted(icon);
      const seen = { x: box.left - origin.left, y: box.top - origin.top };
      const at = { x: seen.x - offset.x, y: seen.y - offset.y };
      const host = icon.dataset["host"] ?? "";
      now.set(host, at);
      const was = places.get(host);
      if (was === undefined || (Math.abs(was.x - at.x) < 1 && Math.abs(was.y - at.y) < 1)) continue;
      moves.push({ icon, from: { x: was.x + offset.x, y: was.y + offset.y }, to: at });
    }
    for (const { icon, from, to } of moves) {
      glides.get(icon)?.cancel();
      glides.delete(icon);
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) continue;
      glides.set(
        icon,
        icon.animate(
          [
            { transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)` },
            { transform: "none" },
          ],
          { duration: DURATION, easing: EASING },
        ),
      );
    }
    places = now;
  }).observe(root, { childList: true, subtree: true });
};
