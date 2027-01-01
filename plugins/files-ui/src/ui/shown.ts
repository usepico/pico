import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";

export const CrumbRoom = Mount.makeStream("pico/files-ui/CrumbRoom", {}, (element: HTMLElement) =>
  Stream.callback<number>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const sizes = new ResizeObserver(([entry]) => {
          if (entry !== undefined) Queue.offerUnsafe(queue, Math.floor(entry.contentRect.width));
        });
        sizes.observe(element);
        return sizes;
      }),
      (sizes) => Effect.sync(() => sizes.disconnect()),
    ),
  ).pipe(Stream.changes),
);

export const WatchMenu = Mount.makeStream("pico/files-ui/WatchMenu", {}, (element: HTMLElement) =>
  Stream.callback<"escape" | "away">((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const inside = (target: EventTarget | null) =>
          target instanceof Node && (element.closest("nav")?.contains(target) ?? false);
        const press = (event: KeyboardEvent) => {
          if (event.key === "Escape") Queue.offerUnsafe(queue, "escape");
        };
        const leave = (event: Event) => {
          if (!inside(event.target)) Queue.offerUnsafe(queue, "away");
        };
        document.addEventListener("keydown", press);
        document.addEventListener("pointerdown", leave, true);
        document.addEventListener("focusin", leave);
        return () => {
          document.removeEventListener("keydown", press);
          document.removeEventListener("pointerdown", leave, true);
          document.removeEventListener("focusin", leave);
        };
      }),
      (stop) => Effect.sync(stop),
    ),
  ),
);

const scrollerOf = (element: HTMLElement) => {
  for (let each = element.parentElement; each !== null; each = each.parentElement) {
    const { overflowY } = getComputedStyle(each);
    if (overflowY === "auto" || overflowY === "scroll") return each;
  }
  return null;
};

// Whether the element is within one view height of what its scroller shows.
export const NearView = Mount.makeStream("pico/files-ui/NearView", {}, (element: HTMLElement) =>
  Stream.callback<boolean>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const marks = new IntersectionObserver(
          (entries) => {
            const last = entries.at(-1);
            if (last !== undefined) Queue.offerUnsafe(queue, last.isIntersecting);
          },
          { root: scrollerOf(element), rootMargin: "100% 0px" },
        );
        marks.observe(element);
        return marks;
      }),
      (marks) => Effect.sync(() => marks.disconnect()),
    ),
  ).pipe(Stream.changes),
);
