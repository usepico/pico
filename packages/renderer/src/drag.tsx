import {
  type Announcements,
  type CollisionDetection,
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { Dragged, Resized } from "@usepico/ui-api";
import type { Dispatch } from "./context.ts";
import {
  type Bound,
  type Drag,
  type DragKit,
  DragTo,
  type Gestures,
  type Resize,
} from "./gestures.ts";
import { hitOf, type Point, type Target, targetAt, within } from "./hit.ts";
import { TreeView } from "./nodes.tsx";
import { decodeDeviceTree, type DeviceTreeOf } from "./tree.ts";

// What a source carries for its Scope to read when its drag starts: an item for the innermost
// onDrag around it, or a splitter.
type Grip =
  | { readonly _tag: "Item"; readonly drag: Drag; readonly to: string }
  | { readonly _tag: "Resize"; readonly resize: Resize };

type Held =
  | { readonly _tag: "Item"; readonly drag: Drag; readonly to: string; last: string }
  | { readonly _tag: "Resize"; readonly resize: Resize; readonly from: Point; last: number };

interface Scoped {
  readonly targets: Set<Target>;
  // Forces a splitter's cursor from the press, so the move that starts its drag shows it too.
  readonly press: (axis: "x" | "y") => void;
}

const ScopeContext = createContext<Scoped>({ targets: new Set(), press: () => {} });

const ghostOffset: Point = { x: 12, y: 10 };

const silent: Announcements = {
  onDragStart: () => undefined,
  onDragOver: () => undefined,
  onDragEnd: () => undefined,
  onDragCancel: () => undefined,
};

const resizeCursor = (axis: "x" | "y") => {
  const sheet = document.createElement("style");
  sheet.textContent = `* { cursor: ${axis === "x" ? "col-resize" : "row-resize"} !important; }`;
  document.head.append(sheet);
  return () => sheet.remove();
};

const pointOf = (event: Event): Point =>
  event instanceof MouseEvent ? { x: event.clientX, y: event.clientY } : { x: 0, y: 0 };

const Scope = ({
  dispatch,
  children,
}: {
  readonly dispatch: Dispatch;
  readonly children: ReactNode;
}) => {
  const send = useRef(dispatch);
  send.current = dispatch;
  const [targets] = useState(() => new Set<Target>());
  const pointer = useRef<Point>({ x: 0, y: 0 });
  const held = useRef<Held | undefined>(undefined);
  const restoreCursor = useRef(() => {});
  const box = useRef<HTMLDivElement>(null);
  const [ghost, setGhost] = useState<DeviceTreeOf | undefined>(undefined);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const live = useRef({
    place: () => {
      const element = box.current;
      if (element === null) return;
      element.style.left = `${pointer.current.x + ghostOffset.x}px`;
      element.style.top = `${pointer.current.y + ghostOffset.y}px`;
    },
    over: () => {
      const item = held.current;
      if (item?._tag !== "Item") return;
      const found = targetAt(targets, item.drag.kind, pointer.current);
      const hit = found === undefined ? null : hitOf(found.drop, found.element, pointer.current);
      const key = JSON.stringify(hit);
      if (key === item.last) return;
      item.last = key;
      const over: Dragged =
        hit === null
          ? { type: "over", drag: item.drag.id, drop: null }
          : { type: "over", drag: item.drag.id, ...hit };
      send.current(item.to, over);
    },
    resized: (end: boolean) => {
      const splitter = held.current;
      if (splitter?._tag !== "Resize") return;
      const { axis, event } = splitter.resize;
      const delta =
        axis === "x" ? pointer.current.x - splitter.from.x : pointer.current.y - splitter.from.y;
      if (!end && delta === splitter.last) return;
      splitter.last = delta;
      const resized: Resized = { delta, end };
      send.current(event, resized);
    },
    force: (axis: "x" | "y") => {
      live.unforce();
      restoreCursor.current = resizeCursor(axis);
    },
    unforce: () => {
      restoreCursor.current();
      restoreCursor.current = () => {};
    },
    // Ends the gesture once, whichever of the pointer and dnd-kit ends it first.
    finish: (how: "drop" | "cancel") => {
      const gesture = held.current;
      if (gesture === undefined) return;
      held.current = undefined;
      live.unforce();
      setGhost(undefined);
      if (gesture._tag === "Resize") {
        const resized: Resized =
          how === "drop" ? { delta: gesture.last, end: true } : { delta: 0, end: true };
        send.current(gesture.resize.event, resized);
        return;
      }
      const found =
        how === "drop" ? targetAt(targets, gesture.drag.kind, pointer.current) : undefined;
      const ended: Dragged =
        found === undefined
          ? { type: "cancel", drag: gesture.drag.id }
          : {
              type: "drop",
              drag: gesture.drag.id,
              ...hitOf(found.drop, found.element, pointer.current),
            };
      send.current(gesture.to, ended);
    },
  }).current;
  const scope = useRef<Scoped>({ targets, press: live.force }).current;

  // dnd-kit reports an end only after React has drawn the drag, so a pointer that moves and lets
  // go within one frame would leave the gesture held; these listeners see each event first.
  useEffect(() => {
    const track = (event: PointerEvent) => {
      pointer.current = { x: event.clientX, y: event.clientY };
      live.place();
      live.over();
      live.resized(false);
    };
    const up = (event: PointerEvent) => {
      track(event);
      live.finish("drop");
    };
    const options = { capture: true, passive: true };
    document.addEventListener("pointermove", track, options);
    document.addEventListener("pointerup", up, options);
    return () => {
      document.removeEventListener("pointermove", track, options);
      document.removeEventListener("pointerup", up, options);
      live.finish("cancel");
    };
  }, []);

  const collisions: CollisionDetection = ({ pointerCoordinates }) => {
    const item = held.current;
    if (item?._tag !== "Item" || pointerCoordinates === null) return [];
    const found = targetAt(targets, item.drag.kind, pointerCoordinates);
    return found === undefined ? [] : [{ id: found.drop.id }];
  };

  return (
    <ScopeContext.Provider value={scope}>
      <DndContext
        sensors={sensors}
        collisionDetection={collisions}
        accessibility={{ announcements: silent, screenReaderInstructions: { draggable: "" } }}
        autoScroll={{
          layoutShiftCompensation: false,
          canScroll: (element) =>
            held.current?._tag === "Item" &&
            within(element.getBoundingClientRect(), pointer.current),
        }}
        onDragStart={({ active, activatorEvent }) => {
          const grip: Grip | undefined = active.data.current?.grip;
          if (grip === undefined) return;
          if (grip._tag === "Resize") {
            held.current = { ...grip, from: pointOf(activatorEvent), last: 0 };
            live.force(grip.resize.axis);
            live.resized(false);
            return;
          }
          held.current = { ...grip, last: JSON.stringify(null) };
          const start: Dragged = { type: "start", drag: grip.drag.id, kind: grip.drag.kind };
          send.current(grip.to, start);
          setGhost(grip.drag.ghost === undefined ? undefined : decodeDeviceTree(grip.drag.ghost));
          live.place();
          live.over();
        }}
        onDragMove={() => live.over()}
        onDragEnd={() => live.finish("drop")}
        onDragCancel={() => live.finish("cancel")}
        onDragAbort={() => live.unforce()}
      >
        {children}
      </DndContext>
      {createPortal(
        <div ref={box} style={{ position: "fixed", pointerEvents: "none", zIndex: 2147483647 }}>
          {ghost === undefined ? null : <TreeView tree={ghost} />}
        </div>,
        document.body,
      )}
    </ScopeContext.Provider>
  );
};

const useGestures = ({ drag, drop, resize }: Gestures): Bound => {
  const own = useId();
  const to = useContext(DragTo);
  const { targets, press } = useContext(ScopeContext);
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
  const target = useDroppable({ id: drop?.id ?? `${own} drop`, disabled: drop === undefined });
  const element = useRef<HTMLElement | null>(null);
  const dropped = useRef(drop);
  dropped.current = drop;
  useLayoutEffect(() => {
    const entry: Target = { element, drop: dropped };
    targets.add(entry);
    return () => {
      targets.delete(entry);
    };
  }, [targets]);
  const setSource = source.setNodeRef;
  const setTarget = target.setNodeRef;
  const ref = useCallback(
    (node: unknown) => {
      const html = node instanceof HTMLElement ? node : null;
      element.current = html;
      setSource(html);
      setTarget(html);
    },
    [setSource, setTarget],
  );
  const down = source.listeners?.onPointerDown;
  return {
    ref,
    onPointerDown:
      down === undefined
        ? undefined
        : (event) => {
            if (grip?._tag === "Resize" && event.nativeEvent.button === 0) press(grip.resize.axis);
            down(event);
          },
  };
};

export const drag: DragKit = { Scope, useGestures };
