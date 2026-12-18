import {
  type Announcements,
  type Collision,
  type CollisionDetection,
  DndContext,
  DragOverlay,
  PointerSensor,
  useDndContext,
  useDndMonitor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { type ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Dragged, Resized } from "@usepico/ui-api";
import type { Dispatch } from "./context.ts";
import {
  type Bound,
  type Drag,
  type DragKit,
  type Drop,
  DragTo,
  type Gestures,
  type Resize,
} from "./gestures.ts";
import { type Candidate, type Hit, hitOf, targetAt } from "./hit.ts";
import type { Point } from "./zones.ts";
import { TreeView } from "./nodes.tsx";
import { decodeDeviceTree, type DeviceTreeOf } from "./tree.ts";

// What a source carries for its Scope to read when its drag starts: an item for the innermost
// onDrag around it, or a splitter.
type Grip =
  | { readonly _tag: "Item"; readonly drag: Drag; readonly to: string }
  | { readonly _tag: "Resize"; readonly resize: Resize };

type Held =
  | { readonly _tag: "Item"; readonly drag: Drag; readonly to: string; last: string }
  | { readonly _tag: "Resize"; readonly resize: Resize; last: number };

interface Ghost {
  readonly tree: DeviceTreeOf;
  readonly at: Point;
}

const ghostOffset: Point = { x: 12, y: 10 };

const silent: Announcements = {
  onDragStart: () => undefined,
  onDragOver: () => undefined,
  onDragEnd: () => undefined,
  onDragCancel: () => undefined,
};

const pointOf = (event: Event | null): Point =>
  event instanceof MouseEvent ? { x: event.clientX, y: event.clientY } : { x: 0, y: 0 };

const hitIn = (collisions: ReadonlyArray<Collision> | null): Hit | null => {
  const hit: Hit | undefined = collisions?.[0]?.data?.["hit"];
  return hit ?? null;
};

const resizeCursor = (axis: "x" | "y") => {
  const sheet = document.createElement("style");
  sheet.textContent = `* { cursor: ${axis === "x" ? "col-resize" : "row-resize"} !important; }`;
  document.head.append(sheet);
  return () => sheet.remove();
};

// Forces a splitter's cursor from the press dnd-kit takes, so the move that starts its drag and
// every move off the thin splitter show it too.
const ResizeCursor = () => {
  const { draggableNodes } = useDndContext();
  const restore = useRef<(() => void) | undefined>(undefined);
  const unforce = () => {
    restore.current?.();
    restore.current = undefined;
  };
  useDndMonitor({
    onDragPending: ({ id }) => {
      if (restore.current !== undefined) return;
      const grip: Grip | undefined = draggableNodes.get(id)?.data.current?.["grip"];
      if (grip?._tag === "Resize") restore.current = resizeCursor(grip.resize.axis);
    },
    onDragAbort: unforce,
    onDragEnd: unforce,
    onDragCancel: unforce,
  });
  useEffect(() => unforce, []);
  return null;
};

const Scope = ({
  dispatch,
  children,
}: {
  readonly dispatch: Dispatch;
  readonly children: ReactNode;
}) => {
  const send = useRef(dispatch);
  send.current = dispatch;
  const held = useRef<Held | undefined>(undefined);
  const [ghost, setGhost] = useState<Ghost | undefined>(undefined);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  // dnd-kit measures droppableRects when a drag starts, and a scroll view that scrolls during the
  // drag moves its targets after that, so this reads each target's element.
  const collisions: CollisionDetection = ({ droppableContainers, pointerCoordinates }) => {
    const item = held.current;
    if (item?._tag !== "Item" || pointerCoordinates === null) return [];
    const candidates = droppableContainers.flatMap((container): ReadonlyArray<Candidate> => {
      const drop: Drop | undefined = container.data.current?.["drop"];
      const element = container.node.current;
      return drop === undefined || element === null ? [] : [{ drop, element }];
    });
    const found = targetAt(candidates, item.drag.kind, pointerCoordinates);
    return found === undefined
      ? []
      : [{ id: found.drop.id, data: { hit: hitOf(found, pointerCoordinates) } }];
  };

  const overAt = (found: ReadonlyArray<Collision> | null) => {
    const gesture = held.current;
    if (gesture?._tag !== "Item") return;
    const hit = hitIn(found);
    const key = JSON.stringify(hit);
    if (key === gesture.last) return;
    gesture.last = key;
    const over: Dragged =
      hit === null
        ? { type: "over", drag: gesture.drag.id, drop: null }
        : { type: "over", drag: gesture.drag.id, ...hit };
    send.current(gesture.to, over);
  };

  const end = (how: "drop" | "cancel", delta: Point, hit: Hit | null) => {
    const gesture = held.current;
    if (gesture === undefined) return;
    held.current = undefined;
    if (gesture._tag === "Resize") {
      const moved = gesture.resize.axis === "x" ? delta.x : delta.y;
      const resized: Resized = { delta: how === "drop" ? moved : 0, end: true };
      send.current(gesture.resize.event, resized);
      return;
    }
    const ended: Dragged =
      how === "drop" && hit !== null
        ? { type: "drop", drag: gesture.drag.id, ...hit }
        : { type: "cancel", drag: gesture.drag.id };
    send.current(gesture.to, ended);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisions}
      accessibility={{ announcements: silent, screenReaderInstructions: { draggable: "" } }}
      autoScroll={{
        layoutShiftCompensation: false,
        canScroll: () => held.current?._tag === "Item",
      }}
      onDragStart={({ active, activatorEvent }) => {
        const grip: Grip | undefined = active.data.current?.["grip"];
        if (grip === undefined) return;
        const tree = grip._tag === "Item" ? grip.drag.ghost : undefined;
        setGhost(
          tree === undefined
            ? undefined
            : { tree: decodeDeviceTree(tree), at: pointOf(activatorEvent) },
        );
        if (grip._tag === "Resize") {
          held.current = { ...grip, last: 0 };
          return;
        }
        held.current = { ...grip, last: JSON.stringify(null) };
        const start: Dragged = { type: "start", drag: grip.drag.id, kind: grip.drag.kind };
        send.current(grip.to, start);
      }}
      onDragOver={({ collisions: found }) => overAt(found)}
      onDragMove={({ delta, collisions: found }) => {
        const gesture = held.current;
        if (gesture?._tag !== "Resize") {
          overAt(found);
          return;
        }
        const { axis, event } = gesture.resize;
        const moved = axis === "x" ? delta.x : delta.y;
        if (moved === gesture.last) return;
        gesture.last = moved;
        const resized: Resized = { delta: moved, end: false };
        send.current(event, resized);
      }}
      onDragEnd={({ delta, collisions: found }) => end("drop", delta, hitIn(found))}
      onDragCancel={({ delta }) => end("cancel", delta, null)}
    >
      <ResizeCursor />
      {children}
      {createPortal(
        <DragOverlay
          dropAnimation={null}
          zIndex={2147483647}
          style={{
            pointerEvents: "none",
            ...(ghost === undefined
              ? {}
              : { left: ghost.at.x + ghostOffset.x, top: ghost.at.y + ghostOffset.y }),
          }}
        >
          {ghost === undefined ? null : <TreeView tree={ghost.tree} />}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  );
};

const useGestures = ({ drag, drop, resize }: Gestures): Bound => {
  const own = useId();
  const to = useContext(DragTo);
  const grip: Grip | undefined =
    resize !== undefined
      ? { _tag: "Resize", resize }
      : drag !== undefined && to !== undefined
        ? { _tag: "Item", drag, to }
        : undefined;
  const source = useDraggable({
    id: grip?._tag === "Item" ? grip.drag.id : `${own} grip`,
    disabled: grip === undefined,
    data: { grip },
  });
  const target = useDroppable({
    id: drop?.id ?? `${own} drop`,
    disabled: drop === undefined,
    data: { drop },
  });
  const setSource = source.setNodeRef;
  const setTarget = target.setNodeRef;
  const ref = useCallback(
    (node: unknown) => {
      const html = node instanceof HTMLElement ? node : null;
      setSource(html);
      setTarget(html);
    },
    [setSource, setTarget],
  );
  const down = source.listeners?.onPointerDown;
  return { ref, onPointerDown: down === undefined ? undefined : (event) => down(event) };
};

export const drag: DragKit = { Scope, useGestures };
