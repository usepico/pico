import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";

interface Listening {
  readonly addEventListener: (
    type: string,
    listener: (event: GuardedEvent) => void,
    capture: true,
  ) => void;
  readonly removeEventListener: (
    type: string,
    listener: (event: GuardedEvent) => void,
    capture: true,
  ) => void;
}
interface Guarded {
  readonly ownerDocument: Listening;
  readonly getAttribute: (name: string) => string | null;
  readonly contains: (other: Node | null) => boolean;
}
interface GuardedEvent {
  readonly target: Node | null;
  readonly detail?: number;
  readonly key?: string;
  readonly repeat?: boolean;
  readonly preventDefault: () => void;
  readonly stopImmediatePropagation: () => void;
}

export const sendStateAttribute = "data-send-state";

// The window's views hear events from one listener on their root in the capture phase, so an element around the
// item cannot get before them. The document's capture listener does: the element's views never hear a held Enter,
// nor the second click of a double click while the element's data-send-state says the run is open.
export const Guard = Mount.makeStream("pico/composer-ui/Guard", { args: {} }, (node: Guarded) =>
  Stream.callback<never>(() =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const listener = (event: GuardedEvent) => {
          const doubled =
            event.detail !== undefined &&
            event.detail > 1 &&
            node.getAttribute(sendStateAttribute) !== "Send";
          const held = event.key === "Enter" && event.repeat === true;
          if ((!doubled && !held) || !node.contains(event.target)) return;
          event.preventDefault();
          event.stopImmediatePropagation();
        };
        node.ownerDocument.addEventListener("click", listener, true);
        node.ownerDocument.addEventListener("keydown", listener, true);
        return listener;
      }),
      (listener) =>
        Effect.sync(() => {
          node.ownerDocument.removeEventListener("click", listener, true);
          node.ownerDocument.removeEventListener("keydown", listener, true);
        }),
    ),
  ),
);
