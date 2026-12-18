import * as Schema from "effect/Schema";
import { type Call, Call as CallSchema, Fetch, OnCall, OnEvent, OnOpen } from "./call.ts";
import { Color } from "./color.ts";
import { type Drag, gestures, type ViewGestures } from "./drag.ts";
import { TextStyle, ViewStyle } from "./style.ts";
import { ThemeLayer } from "./theme.ts";

const k = Schema.optionalKey(Schema.String);

type TextNode = {
  readonly t: "Text";
  readonly k?: string;
  readonly p?: {
    readonly style?: TextStyle;
    readonly numberOfLines?: number;
    readonly selectable?: boolean;
  };
  readonly c?: ReadonlyArray<string | TextNode>;
};
const TextNode: Schema.Codec<TextNode> = Schema.Struct({
  t: Schema.Literal("Text"),
  k,
  p: Schema.optionalKey(
    Schema.Struct({
      style: Schema.optionalKey(TextStyle),
      numberOfLines: Schema.optionalKey(Schema.Int),
      selectable: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  c: Schema.optionalKey(
    Schema.Array(
      Schema.Union([Schema.String, Schema.suspend((): Schema.Codec<TextNode> => TextNode)]),
    ),
  ),
});

const ImageNode = Schema.Struct({
  t: Schema.Literal("Image"),
  k,
  p: Schema.Struct({
    src: Schema.Union([Schema.Struct({ uri: Schema.String }), Fetch]),
    alt: Schema.String,
    width: Schema.optionalKey(Schema.Finite),
    height: Schema.optionalKey(Schema.Finite),
    style: Schema.optionalKey(ViewStyle),
  }),
});
type ImageNode = typeof ImageNode.Type;

const SvgNode = Schema.Struct({
  t: Schema.Literal("Svg"),
  k,
  p: Schema.Struct({
    xml: Schema.String,
    width: Schema.Finite,
    height: Schema.Finite,
    color: Schema.optionalKey(Color),
  }),
});
type SvgNode = typeof SvgNode.Type;

const ActivityIndicatorNode = Schema.Struct({
  t: Schema.Literal("ActivityIndicator"),
  k,
  p: Schema.optionalKey(
    Schema.Struct({
      size: Schema.optionalKey(Schema.Literals(["small", "large"])),
      color: Schema.optionalKey(Color),
    }),
  ),
});
type ActivityIndicatorNode = typeof ActivityIndicatorNode.Type;

type Leaf = string | TextNode | ImageNode | SvgNode | ActivityIndicatorNode;
const leaves = [Schema.String, TextNode, ImageNode, SvgNode, ActivityIndicatorNode] as const;

// Object type aliases, unlike interfaces, are assignable to Schema.Json; indexing Trees keeps
// the recursion through these generic aliases legal.
interface Trees {
  readonly daemon: Node;
  readonly device: DeviceTree;
}
type Kind = keyof Trees;

type DeviceOnly<K extends Kind, Props> = K extends "device" ? Props : unknown;

type ViewNode<K extends Kind> = {
  readonly t: "View";
  readonly k?: string;
  readonly p?: { readonly style?: ViewStyle; readonly hoverStyle?: ViewStyle } & DeviceOnly<
    K,
    ViewGestures
  >;
  readonly c?: ReadonlyArray<Trees[K]>;
};
type ScrollViewNode<K extends Kind> = {
  readonly t: "ScrollView";
  readonly k?: string;
  readonly p?: {
    readonly horizontal?: boolean;
    readonly reveal?: string;
    readonly style?: ViewStyle;
  };
  readonly c?: ReadonlyArray<Trees[K]>;
};
type PressableNode<K extends Kind, Press> = {
  readonly t: "Pressable";
  readonly k?: string;
  readonly p: {
    readonly onPress: Press;
    readonly disabled?: boolean;
    readonly style?: ViewStyle;
    readonly pressedStyle?: ViewStyle;
    readonly hoverStyle?: ViewStyle;
    readonly label?: string;
  } & DeviceOnly<K, { readonly drag?: Drag }>;
  readonly c?: ReadonlyArray<Trees[K]>;
};
type ThemeNode<K extends Kind> = {
  readonly t: "Theme";
  readonly k?: string;
  readonly p: ThemeLayer;
  readonly c?: ReadonlyArray<Trees[K]>;
};

const containers = <
  N,
  Press,
  ViewFields extends Schema.Struct.Fields,
  PressFields extends Schema.Struct.Fields,
>(
  node: Schema.Codec<N>,
  onPress: Schema.Codec<Press>,
  own: { readonly view: ViewFields; readonly pressable: PressFields },
) => {
  const c = Schema.optionalKey(Schema.Array(node));
  const hoverStyle = Schema.optionalKey(ViewStyle);
  return [
    Schema.Struct({
      t: Schema.Literal("View"),
      k,
      p: Schema.optionalKey(
        Schema.Struct({ style: Schema.optionalKey(ViewStyle), hoverStyle, ...own.view }),
      ),
      c,
    }),
    Schema.Struct({
      t: Schema.Literal("ScrollView"),
      k,
      p: Schema.optionalKey(
        Schema.Struct({
          horizontal: Schema.optionalKey(Schema.Boolean),
          reveal: Schema.optionalKey(Schema.String),
          style: Schema.optionalKey(ViewStyle),
        }),
      ),
      c,
    }),
    Schema.Struct({
      t: Schema.Literal("Pressable"),
      k,
      p: Schema.Struct({
        onPress,
        disabled: Schema.optionalKey(Schema.Boolean),
        style: Schema.optionalKey(ViewStyle),
        pressedStyle: Schema.optionalKey(ViewStyle),
        hoverStyle,
        label: Schema.optionalKey(Schema.String),
        ...own.pressable,
      }),
      c,
    }),
    Schema.Struct({ t: Schema.Literal("Theme"), k, p: ThemeLayer, c }),
  ] as const;
};

type SubscribeNode = {
  readonly t: "Subscribe";
  readonly k?: string;
  readonly p: Call;
};
const SubscribeNode = Schema.Struct({ t: Schema.Literal("Subscribe"), k, p: CallSchema });
type DeviceNode = {
  readonly t: "Device";
  readonly k?: string;
  readonly p: {
    readonly module: Fetch;
    readonly export: string;
    readonly props: Schema.Json;
    readonly opens?: boolean;
  };
};

export type Node =
  | Leaf
  | ViewNode<"daemon">
  | ScrollViewNode<"daemon">
  | PressableNode<"daemon", { readonly call: Call } | { readonly open: Call }>
  | ThemeNode<"daemon">
  | SubscribeNode
  | DeviceNode;

export const Node: Schema.Codec<Node> = Schema.Union([
  ...leaves,
  ...containers(
    Schema.suspend((): Schema.Codec<Node> => Node),
    Schema.Union([OnCall, OnOpen]),
    { view: {}, pressable: {} },
  ),
  SubscribeNode,
  Schema.Struct({
    t: Schema.Literal("Device"),
    k,
    p: Schema.Struct({
      module: Fetch,
      export: Schema.String,
      props: Schema.Json,
      opens: Schema.optionalKey(Schema.Boolean),
    }),
  }),
]);

const TextInputNode = Schema.Struct({
  t: Schema.Literal("TextInput"),
  k,
  p: Schema.Struct({
    value: Schema.String,
    onChangeText: OnEvent,
    onSubmit: Schema.optionalKey(OnEvent),
    placeholder: Schema.optionalKey(Schema.String),
    multiline: Schema.optionalKey(Schema.Boolean),
    secure: Schema.optionalKey(Schema.Boolean),
    autoFocus: Schema.optionalKey(Schema.Boolean),
    style: Schema.optionalKey(TextStyle),
  }),
});
type TextInputNode = typeof TextInputNode.Type;

const SwitchNode = Schema.Struct({
  t: Schema.Literal("Switch"),
  k,
  p: Schema.Struct({
    value: Schema.Boolean,
    onChange: OnEvent,
    disabled: Schema.optionalKey(Schema.Boolean),
  }),
});
type SwitchNode = typeof SwitchNode.Type;

// tinykeys' binding grammar without its (regex) keys, which Hermes cannot compile.
const keys = Schema.String.check(
  Schema.isPattern(/^(?!.*(?:^|[ +])\([^ ]+\)(?: |$))/, {
    expected: "a tinykeys key binding without a (regex) key",
  }),
);

const Binding = Schema.Struct({
  keys,
  on: Schema.optionalKey(Schema.Literals(["keydown", "keyup"])),
  inInputs: Schema.optionalKey(Schema.Boolean),
  event: Schema.String,
});

type KeysNode = {
  readonly t: "Keys";
  readonly k?: string;
  readonly p: { readonly bindings: ReadonlyArray<typeof Binding.Type> };
  readonly c?: ReadonlyArray<DeviceTree>;
};

export type DeviceTree =
  | Leaf
  | ViewNode<"device">
  | ScrollViewNode<"device">
  | PressableNode<"device", { readonly event: string }>
  | ThemeNode<"device">
  | SubscribeNode
  | TextInputNode
  | SwitchNode
  | KeysNode;

export const DeviceTree: Schema.Codec<DeviceTree> = Schema.Union([
  ...leaves,
  ...containers(
    Schema.suspend((): Schema.Codec<DeviceTree> => DeviceTree),
    OnEvent,
    gestures(Schema.suspend((): Schema.Codec<DeviceTree> => DeviceTree)),
  ),
  SubscribeNode,
  TextInputNode,
  SwitchNode,
  Schema.Struct({
    t: Schema.Literal("Keys"),
    k,
    p: Schema.Struct({ bindings: Schema.Array(Binding) }),
    c: Schema.optionalKey(Schema.Array(Schema.suspend((): Schema.Codec<DeviceTree> => DeviceTree))),
  }),
]);
