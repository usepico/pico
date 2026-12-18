import { type ComponentType, createContext, type ReactNode } from "react";
import type { PointerEvent } from "react-native";
import type { DeviceTree } from "@usepico/ui-api";
import type { Dispatch } from "./context.ts";

type ViewProps = NonNullable<Extract<DeviceTree, { readonly t: "View" }>["p"]>;

export type Drag = NonNullable<ViewProps["drag"]>;
export type Drop = NonNullable<ViewProps["drop"]>;
export type Resize = NonNullable<ViewProps["resize"]>;

export interface Gestures {
  readonly drag: Drag | undefined;
  readonly drop: Drop | undefined;
  readonly resize: Resize | undefined;
}

export const gesturesOf = (props: {
  readonly [prop: string]: unknown;
  readonly drag?: Drag;
  readonly drop?: Drop;
  readonly resize?: Resize;
}): Gestures | undefined =>
  props.drag === undefined && props.drop === undefined && props.resize === undefined
    ? undefined
    : { drag: props.drag, drop: props.drop, resize: props.resize };

// What the element of a node with gestures takes: its element, and the pointer down that may start
// a drag.
export interface Bound {
  readonly ref: (element: unknown) => void;
  readonly onPointerDown: ((event: PointerEvent) => void) | undefined;
}

// Drags as a shell's pointer draws them: Scope holds one Device's drags and useGestures binds a
// node's element to them. A shell that gives none leaves drag, drop and resize inert.
export interface DragKit {
  readonly Scope: ComponentType<{ readonly dispatch: Dispatch; readonly children: ReactNode }>;
  readonly useGestures: (gestures: Gestures) => Bound;
}

// The drag kit the shell gave Roots.
export const Drags = createContext<DragKit | undefined>(undefined);

// The event of the innermost View with onDrag around a node.
export const DragTo = createContext<string | undefined>(undefined);
