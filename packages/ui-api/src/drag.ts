import * as Schema from "effect/Schema";
import { OnEvent } from "./call.ts";
import type { DeviceTree } from "./nodes.ts";

export type Drag = {
  readonly id: string;
  readonly kind: string;
  readonly ghost?: DeviceTree;
};

export type ViewGestures = {
  readonly drag?: Drag;
  readonly drop?: {
    readonly id: string;
    readonly accepts: ReadonlyArray<string>;
    readonly mode: "zones" | "list" | "plain";
    readonly axis?: "x" | "y";
  };
  readonly resize?: { readonly event: string; readonly axis: "x" | "y" };
  readonly onDrag?: { readonly event: string };
};

const axis = Schema.Literals(["x", "y"]);

// The props a device tree's View and Pressable add, whose ghost is a device tree.
export const gestures = (tree: Schema.Codec<DeviceTree>) => {
  const drag = Schema.optionalKey(
    Schema.Struct({ id: Schema.String, kind: Schema.String, ghost: Schema.optionalKey(tree) }),
  );
  return {
    view: {
      drag,
      drop: Schema.optionalKey(
        Schema.Struct({
          id: Schema.String,
          accepts: Schema.Array(Schema.String),
          mode: Schema.Literals(["zones", "list", "plain"]),
          axis: Schema.optionalKey(axis),
        }),
      ),
      resize: Schema.optionalKey(Schema.Struct({ event: Schema.String, axis })),
      onDrag: Schema.optionalKey(OnEvent),
    },
    pressable: { drag },
  };
};

const Zone = Schema.Literals(["left", "right", "top", "bottom", "center"]);
const at = { zone: Schema.optionalKey(Zone), index: Schema.optionalKey(Schema.Int) };

export const Dragged = Schema.Union([
  Schema.Struct({ type: Schema.Literal("start"), drag: Schema.String, kind: Schema.String }),
  Schema.Struct({ type: Schema.Literal("over"), drag: Schema.String, drop: Schema.String, ...at }),
  Schema.Struct({ type: Schema.Literal("over"), drag: Schema.String, drop: Schema.Null }),
  Schema.Struct({ type: Schema.Literal("drop"), drag: Schema.String, drop: Schema.String, ...at }),
  Schema.Struct({ type: Schema.Literal("cancel"), drag: Schema.String }),
]);
export type Dragged = typeof Dragged.Type;

export const Resized = Schema.Struct({ delta: Schema.Finite, end: Schema.Boolean });
export type Resized = typeof Resized.Type;
