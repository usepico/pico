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

export interface Bound {
  readonly ref: (element: unknown) => void;
  readonly onPointerDown: ((event: PointerEvent) => void) | undefined;
}

export interface DragKit {
  readonly Scope: ComponentType<{ readonly dispatch: Dispatch; readonly children: ReactNode }>;
  readonly useGestures: (gestures: Gestures) => Bound;
}

export const Drags = createContext<DragKit | undefined>(undefined);

export const DragTo = createContext<string | undefined>(undefined);
