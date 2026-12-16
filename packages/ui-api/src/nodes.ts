import * as Schema from "effect/Schema";
import { type Call, Call as CallSchema, Fetch, OnCall, OnEvent } from "./call.ts";
import { Color } from "./color.ts";
import { TextStyle, ViewStyle } from "./style.ts";
import { ThemeLayer } from "./theme.ts";

interface TextNode {
  readonly t: "Text";
  readonly p?: {
    readonly style?: TextStyle;
    readonly numberOfLines?: number;
    readonly selectable?: boolean;
  };
  readonly c?: ReadonlyArray<string | TextNode>;
}
const TextNode: Schema.Codec<TextNode> = Schema.Struct({
  t: Schema.Literal("Text"),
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

interface ViewNode<N> {
  readonly t: "View";
  readonly p?: { readonly style?: ViewStyle };
  readonly c?: ReadonlyArray<N>;
}
interface ScrollViewNode<N> {
  readonly t: "ScrollView";
  readonly p?: { readonly horizontal?: boolean; readonly style?: ViewStyle };
  readonly c?: ReadonlyArray<N>;
}
interface PressableNode<N, Press> {
  readonly t: "Pressable";
  readonly p: {
    readonly onPress: Press;
    readonly disabled?: boolean;
    readonly style?: ViewStyle;
    readonly pressedStyle?: ViewStyle;
    readonly label?: string;
  };
  readonly c?: ReadonlyArray<N>;
}
interface ThemeNode<N> {
  readonly t: "Theme";
  readonly p: ThemeLayer;
  readonly c?: ReadonlyArray<N>;
}

const containers = <N, Press>(node: Schema.Codec<N>, onPress: Schema.Codec<Press>) => {
  const c = Schema.optionalKey(Schema.Array(node));
  return [
    Schema.Struct({
      t: Schema.Literal("View"),
      p: Schema.optionalKey(Schema.Struct({ style: Schema.optionalKey(ViewStyle) })),
      c,
    }),
    Schema.Struct({
      t: Schema.Literal("ScrollView"),
      p: Schema.optionalKey(
        Schema.Struct({
          horizontal: Schema.optionalKey(Schema.Boolean),
          style: Schema.optionalKey(ViewStyle),
        }),
      ),
      c,
    }),
    Schema.Struct({
      t: Schema.Literal("Pressable"),
      p: Schema.Struct({
        onPress,
        disabled: Schema.optionalKey(Schema.Boolean),
        style: Schema.optionalKey(ViewStyle),
        pressedStyle: Schema.optionalKey(ViewStyle),
        label: Schema.optionalKey(Schema.String),
      }),
      c,
    }),
    Schema.Struct({ t: Schema.Literal("Theme"), p: ThemeLayer, c }),
  ] as const;
};

interface SubscribeNode {
  readonly t: "Subscribe";
  readonly p: Call;
}
interface DeviceNode {
  readonly t: "Device";
  readonly p: { readonly module: Fetch; readonly export: string; readonly props: Schema.Json };
}

export type Node =
  | Leaf
  | ViewNode<Node>
  | ScrollViewNode<Node>
  | PressableNode<Node, { readonly call: Call }>
  | ThemeNode<Node>
  | SubscribeNode
  | DeviceNode;

export const Node: Schema.Codec<Node> = Schema.Union([
  ...leaves,
  ...containers(
    Schema.suspend((): Schema.Codec<Node> => Node),
    OnCall,
  ),
  Schema.Struct({ t: Schema.Literal("Subscribe"), p: CallSchema }),
  Schema.Struct({
    t: Schema.Literal("Device"),
    p: Schema.Struct({ module: Fetch, export: Schema.String, props: Schema.Json }),
  }),
]);

const TextInputNode = Schema.Struct({
  t: Schema.Literal("TextInput"),
  p: Schema.Struct({
    value: Schema.String,
    onChangeText: OnEvent,
    onSubmit: Schema.optionalKey(OnEvent),
    placeholder: Schema.optionalKey(Schema.String),
    multiline: Schema.optionalKey(Schema.Boolean),
    secure: Schema.optionalKey(Schema.Boolean),
    style: Schema.optionalKey(TextStyle),
  }),
});
type TextInputNode = typeof TextInputNode.Type;

const SwitchNode = Schema.Struct({
  t: Schema.Literal("Switch"),
  p: Schema.Struct({
    value: Schema.Boolean,
    onChange: OnEvent,
    disabled: Schema.optionalKey(Schema.Boolean),
  }),
});
type SwitchNode = typeof SwitchNode.Type;

export type DeviceTree =
  | Leaf
  | ViewNode<DeviceTree>
  | ScrollViewNode<DeviceTree>
  | PressableNode<DeviceTree, { readonly event: string }>
  | ThemeNode<DeviceTree>
  | TextInputNode
  | SwitchNode;

export const DeviceTree: Schema.Codec<DeviceTree> = Schema.Union([
  ...leaves,
  ...containers(
    Schema.suspend((): Schema.Codec<DeviceTree> => DeviceTree),
    OnEvent,
  ),
  TextInputNode,
  SwitchNode,
]);
