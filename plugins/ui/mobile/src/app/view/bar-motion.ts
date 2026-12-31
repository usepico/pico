const DURATION = 280;
const EASING = "cubic-bezier(0.32, 0.72, 0, 1)";

// Glides each host's icon in the bar from where it stood to where a render put it. Not with Reduce Motion.
export const glideIcons = (root: HTMLElement) => {
  let places = new Map<string, { x: number; y: number }>();
  new MutationObserver(() => {
    const bar = root.querySelector(".pico-hbar");
    if (bar === null) return;
    const origin = bar.getBoundingClientRect();
    const now = new Map<string, { x: number; y: number }>();
    const icons = [...bar.querySelectorAll<SVGElement>("[data-host]")];
    for (const icon of icons) for (const running of icon.getAnimations()) running.cancel();
    for (const icon of icons) {
      const box = icon.getBoundingClientRect();
      const at = { x: box.left - origin.left, y: box.top - origin.top };
      now.set(icon.dataset["host"] ?? "", at);
      const was = places.get(icon.dataset["host"] ?? "");
      if (was === undefined || matchMedia("(prefers-reduced-motion: reduce)").matches) continue;
      if (Math.abs(was.x - at.x) < 1 && Math.abs(was.y - at.y) < 1) continue;
      icon.animate(
        [{ transform: `translate(${was.x - at.x}px, ${was.y - at.y}px)` }, { transform: "none" }],
        { duration: DURATION, easing: EASING },
      );
    }
    places = now;
  }).observe(root, { childList: true, subtree: true });
};
