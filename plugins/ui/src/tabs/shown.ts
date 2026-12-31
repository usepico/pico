import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";

interface Box {
  checkVisibility: (options: { readonly visibilityProperty: boolean }) => boolean;
  closest: (selector: string) => unknown;
  readonly parentElement: Box | null;
}

// This package is typed without the DOM library, which the daemon's tests cannot take.
const browser = globalThis as unknown as {
  readonly document: {
    readonly visibilityState: string;
    addEventListener: (type: string, listener: () => void) => void;
    removeEventListener: (type: string, listener: () => void) => void;
  };
  readonly MutationObserver: new (listener: () => void) => {
    observe: (
      target: Box,
      options: { readonly attributes: boolean; readonly attributeFilter: ReadonlyArray<string> },
    ) => void;
    disconnect: () => void;
  };
  readonly ResizeObserver: new (listener: () => void) => {
    observe: (target: Box) => void;
    disconnect: () => void;
  };
};

// Whether the user can see the element: the window is in front and nothing hides it or covers it with
// another page, which the phone does by making the page inert. A tab or Space that hides it changes an
// attribute of one of its ancestors, which no layout observer reports.
const sightOf = (element: Box) =>
  Stream.callback<boolean>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const { document, MutationObserver, ResizeObserver } = browser;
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
          for (let each: Box | null = element; each !== null; each = each.parentElement)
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

export const WatchShown = Mount.makeStream("pico/ui/WatchShown", {}, (element: Box) =>
  sightOf(element),
);
