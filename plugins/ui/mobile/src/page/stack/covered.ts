import * as Effect from "effect/Effect";

const OPEN =
  ':is([role="menu"], [role="dialog"], [role="alertdialog"]):not([popover], [data-closed], [hidden]), dialog[open], :popover-open';

// Whether a menu, a dialog or a popover of the page is open, which the bar would stand over: the page says it is not at the
// bottom of its stack for as long as one is. changed runs after each change that may have opened or closed one.
export const watchCovered = (changed: () => void) =>
  Effect.gen(function* () {
    let frame = 0;
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(changed);
    };
    // The selector reads the role and these attributes of any element below the body, so a dialog that leaves from a depth, or
    // closes by an attribute, is seen as well as one that is added to the body.
    const watcher = new MutationObserver(soon);
    watcher.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["open", "data-closed", "hidden", "popover", "role"],
    });
    document.addEventListener("toggle", soon, true);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        watcher.disconnect();
        document.removeEventListener("toggle", soon, true);
        cancelAnimationFrame(frame);
      }),
    );
    return () => document.querySelector(OPEN) !== null;
  });
