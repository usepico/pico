import * as Effect from "effect/Effect";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";

const nearAttribute = "data-near";
const openAttribute = "data-open";

const scrollerOf = (list: HTMLElement) => {
  for (let each = list.parentElement; each !== null; each = each.parentElement) {
    const { overflowY } = getComputedStyle(each);
    if (overflowY === "auto" || overflowY === "scroll") return each;
  }
  return null;
};

// Chromium draws a skipped row within half a view height of the view, contained, so the margin stays above 50%.
export const NearRows = Mount.make("pico/conversation-ui/NearRows", {}, (list: HTMLElement) =>
  Effect.gen(function* () {
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const marks = new IntersectionObserver(
          (entries) => {
            for (const { target, isIntersecting } of entries) {
              target.toggleAttribute(nearAttribute, isIntersecting);
              if (!isIntersecting)
                target.toggleAttribute(
                  openAttribute,
                  target.querySelector('[aria-expanded="true"]') !== null,
                );
            }
          },
          { root: scrollerOf(list), rootMargin: "100% 0px" },
        );
        const rows = new MutationObserver((changes) => {
          for (const { addedNodes, removedNodes } of changes) {
            for (const node of removedNodes) if (node instanceof Element) marks.unobserve(node);
            for (const node of addedNodes) if (node instanceof Element) marks.observe(node);
          }
        });
        for (const row of list.children) marks.observe(row);
        rows.observe(list, { childList: true });
        return () => {
          rows.disconnect();
          marks.disconnect();
        };
      }),
      (stop) => Effect.sync(stop),
    );
    return yield* Effect.never;
  }).pipe(Effect.scoped, Effect.as(Component.noop)),
);
