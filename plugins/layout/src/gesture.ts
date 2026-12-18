import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import { Dragged, Resized } from "@usepico/ui-api";
import { dropped, type Item, itemOf, type Target, targetOf } from "./drag.ts";
import { switchTo } from "./edit.ts";
import type { Layout, SpaceId } from "./layout.ts";
import { resize } from "./move.ts";
import { edgeOf } from "./splitter.ts";
import type { Edge } from "./tree.ts";

export type Gesture =
  | { readonly _tag: "Idle" }
  | {
      readonly _tag: "Dragging";
      readonly item: Item;
      readonly over: Target | undefined;
      readonly from: SpaceId;
    }
  | { readonly _tag: "Resizing"; readonly edge: Pick<Edge, "path" | "index"> };

const decodeDragged = Schema.decodeUnknownOption(Dragged);
const decodeResized = Schema.decodeUnknownOption(Resized);

const dwell = "600 millis";
const idle: Gesture = { _tag: "Idle" };

export const gesturesOf = (tabs: {
  readonly layout: () => Layout;
  readonly commit: (next: Layout) => void;
  readonly draw: () => void;
  readonly area: () => { readonly width: number; readonly height: number };
}) => {
  let gesture: Gesture = idle;
  let preview: Layout | undefined;
  let hovering: { readonly space: SpaceId; readonly fiber: Fiber.Fiber<void> } | undefined;

  const stopHover = () => {
    if (hovering !== undefined) Effect.runFork(Fiber.interrupt(hovering.fiber));
    hovering = undefined;
  };

  const hoverSpace = (space: SpaceId) => {
    if (hovering?.space === space) return;
    stopHover();
    hovering = {
      space,
      fiber: Effect.runFork(
        Effect.andThen(
          Effect.sleep(dwell),
          Effect.sync(() => {
            hovering = undefined;
            tabs.commit(switchTo(tabs.layout(), space));
            tabs.draw();
          }),
        ),
      ),
    };
  };

  const endGesture = () => {
    stopHover();
    gesture = idle;
    preview = undefined;
  };

  const dragged = (value: Schema.Json | undefined) => {
    const decoded = decodeDragged(value);
    if (decoded._tag === "None") return;
    const event = decoded.value;
    const item = itemOf(event.drag);
    if (item === undefined) return;
    switch (event.type) {
      case "start":
        gesture = { _tag: "Dragging", item, over: undefined, from: tabs.layout().current };
        return;
      case "over": {
        if (gesture._tag !== "Dragging") return;
        const target = event.drop === null ? undefined : targetOf(event);
        const over =
          target?._tag !== "Pane" || dropped(tabs.layout(), item, target) !== tabs.layout()
            ? target
            : undefined;
        gesture = { ...gesture, over };
        if (over?._tag === "Space" && over.space !== tabs.layout().current) hoverSpace(over.space);
        else stopHover();
        return;
      }
      case "drop": {
        endGesture();
        const target = targetOf(event);
        return target === undefined ? undefined : tabs.commit(dropped(tabs.layout(), item, target));
      }
      case "cancel": {
        const from = gesture._tag === "Dragging" ? gesture.from : tabs.layout().current;
        endGesture();
        return from === tabs.layout().current
          ? undefined
          : tabs.commit(switchTo(tabs.layout(), from));
      }
    }
  };

  const resized = (arg: string, value: Schema.Json | undefined) => {
    const decoded = decodeResized(value);
    const found = edgeOf(tabs.layout(), arg);
    if (decoded._tag === "None" || found === undefined) return;
    const { space, edge } = found;
    const area = tabs.area();
    const span =
      edge.direction === "row"
        ? (edge.split.width / 100) * area.width
        : (edge.split.height / 100) * area.height;
    const delta = span > 0 ? (decoded.value.delta / span) * 100 : 0;
    const next = resize(tabs.layout(), space.id, edge.path, edge.index, delta);
    if (decoded.value.end) {
      endGesture();
      return tabs.commit(next);
    }
    gesture = { _tag: "Resizing", edge };
    preview = next;
  };

  return {
    gesture: () => gesture,
    preview: () => preview,
    dragged,
    resized,
    end: endGesture,
  };
};
