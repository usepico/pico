import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";

// Whether the user can see the element: the window is in front and nothing hides it or covers it with
// another page, which the phone does by making the page inert. A tab or Space
// that hides it changes an attribute of one of its ancestors, which no layout observer reports.
const sightOf = (element: HTMLElement) =>
  Stream.callback<boolean>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const look = () =>
          Queue.offerUnsafe(
            queue,
            document.visibilityState === "visible" &&
              element.checkVisibility({ visibilityProperty: true }) &&
              element.closest("[inert]") === null,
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

export const WatchShown = Mount.makeStream("pico/ui/WatchShown", {}, (element: HTMLElement) =>
  sightOf(element),
);
