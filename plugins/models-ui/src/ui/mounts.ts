import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Dismissal from "effect/ui/kit/Dismissal";
import * as Positioning from "effect/ui/kit/Positioning";
import * as Mount from "effect/ui/Mount";

// The browser's own, which the types this package is checked with leave out.
interface Row {
  readonly offsetTop: number;
  readonly offsetHeight: number;
}
interface List {
  readonly clientHeight: number;
  readonly querySelector: (selector: string) => Row | null;
  scrollTop: number;
}

const byId = (id: string) => `[id=${JSON.stringify(id)}]`;

// Stands 8 px above the anchor, or below it where side is bottom, level with its left edge, and asks to
// close on Escape, on a press outside and when focus leaves. Above, it keeps its side and shifts to stay
// in the window; below, it flips above the anchor when there is more room there, and a menu that fits on neither
// side, or whose anchor the window has left, slides over the anchor to stay whole. Flipping the alignment too
// makes the flip run before the slide, which a shifted alignment would put first.
export const PlaceAndDismiss = Mount.makeStream(
  "pico/models-ui/PlaceAndDismiss",
  { args: { anchor: Schema.String, side: Schema.Literals(["top", "bottom"]) } },
  (node: Parameters<typeof Dismissal.trackDismissal>[0], { anchor, side }) =>
    Stream.merge(
      Dismissal.trackDismissal(node, {
        insideSelector: byId(anchor),
        reasons: ["escape-key", "outside-press", "focus-out"],
      }),
      Stream.drain(
        Positioning.trackPosition(
          node,
          Positioning.trackArgs(
            {
              align: "start",
              sideOffset: 8,
              positionMethod: "fixed",
              sticky: side === "bottom",
              collisionAvoidance: {
                side: side === "top" ? "shift" : "flip",
                align: side === "top" ? "shift" : "flip",
                fallbackAxisSide: "none",
              },
            },
            { side, anchorSelector: byId(anchor) },
          ),
          Stream.never,
        ),
      ),
    ),
);

// Centers the active row each time moves goes up, unless the list shows it whole.
export const ShowActive = Mount.make(
  "pico/models-ui/ShowActive",
  { args: { moves: Schema.Int } },
  (list: List, _args, changes) =>
    Stream.runForEach(changes, () =>
      Effect.sync(() => {
        const row = list.querySelector("[data-active]");
        if (row === null) return;
        const { offsetTop: top, offsetHeight: height } = row;
        if (top < list.scrollTop || top + height > list.scrollTop + list.clientHeight)
          list.scrollTop = top - (list.clientHeight - height) / 2;
      }),
    ).pipe(Effect.as(Component.noop)),
);
