// The two pages of a move: top goes between its place, at 0, and the right edge of the screen, at 1,
// and under follows it from 30% of its width to the left.
interface Pages {
  readonly top: HTMLElement;
  readonly under: HTMLElement;
}

const duration = 400;
// Ionic's curve for a page push on iOS (core/src/utils/transition/ios.transition.ts).
const easing = "cubic-bezier(0.32, 0.72, 0, 1)";

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const topAt = (at: number) => `translateX(${at * 100}%)`;
const underAt = (at: number) => (still() ? "none" : `translateX(${(at - 1) * 30}%)`);

export const makeSlide = () => {
  let running: { readonly end: () => void } | undefined;
  const clear = ({ top, under }: Pages) => {
    for (const page of [top, under]) page.style.transform = "";
    under.classList.remove("pico-under");
  };
  const place = ({ top, under }: Pages, at: number) => {
    under.classList.add("pico-under");
    top.style.transform = topAt(at);
    under.style.transform = underAt(at);
  };
  return {
    place,
    // Moves the pages from one place to another, then runs ended. A move that has not ended ends at once
    // when finish is called.
    move: (
      pages: Pages,
      {
        from,
        to,
        ended,
      }: { readonly from: number; readonly to: 0 | 1; readonly ended: () => void },
    ) => {
      const end = () => {
        running = undefined;
        clear(pages);
        ended();
      };
      if (still()) return end();
      place(pages, from);
      const timing = {
        duration: duration * Math.abs(to - from),
        easing,
        fill: "forwards",
      } as const;
      const animations = [
        pages.top.animate([{ transform: topAt(from) }, { transform: topAt(to) }], timing),
        pages.under.animate([{ transform: underAt(from) }, { transform: underAt(to) }], timing),
      ];
      const stop = () => {
        for (const animation of animations) animation.cancel();
        end();
      };
      const [first] = animations;
      if (first !== undefined) first.onfinish = stop;
      running = { end: stop };
    },
    finish: () => running?.end(),
    clear,
  };
};
