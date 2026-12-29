import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";

// Whether the user can see the element: the window is in front and nothing hides it. A tab or Space
// that hides it changes an attribute of one of its ancestors, which no layout observer reports.
const sightOf = (element: HTMLElement) =>
  Stream.callback<boolean>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const look = () =>
          Queue.offerUnsafe(
            queue,
            document.visibilityState === "visible" &&
              element.checkVisibility({ visibilityProperty: true }),
          );
        const ancestors = new MutationObserver(look);
        const watchAncestors = () => {
          ancestors.disconnect();
          for (let each: Element | null = element; each !== null; each = each.parentElement)
            ancestors.observe(each, {
              attributes: true,
              attributeFilter: ["class", "style", "hidden", "inert"],
            });
        };
        const sizes = new ResizeObserver(() => {
          watchAncestors();
          look();
        });
        watchAncestors();
        sizes.observe(element);
        document.addEventListener("visibilitychange", look);
        look();
        return () => {
          ancestors.disconnect();
          sizes.disconnect();
          document.removeEventListener("visibilitychange", look);
        };
      }),
      (stop) => Effect.sync(stop),
    ),
  ).pipe(Stream.changes);

export const WatchShown = Mount.makeStream("pico/files-ui/WatchShown", {}, (element: HTMLElement) =>
  sightOf(element),
);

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
