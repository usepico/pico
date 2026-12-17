import { useContext } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  Switch,
  TextInput,
  View,
} from "react-native";
import { DispatchContext, useRenderer } from "./context.ts";
import { DeviceView } from "./device.tsx";
import { Subscription } from "./subscription.tsx";
import { Surface } from "./surface.tsx";
import { gapText, InText, Placeholder, StyledText, topText } from "./text.tsx";
import { color, resolveStyle, ThemeLayerProvider, useTheme } from "./theme.tsx";
import type { AnyNode, AnyTree } from "./tree.ts";

const Children = ({ trees }: { readonly trees: ReadonlyArray<AnyTree> }) => (
  <>
    {trees.map((tree, index) => (
      <TreeView key={index} tree={tree} />
    ))}
  </>
);

// An SVG drawn as an image inherits no CSS color, so its root element carries the color its
// currentColor inherits, unless the SVG declares its own.
const inheriting = (xml: string, fill: string): string =>
  xml.replace(/<svg\b([^>]*)>/, (tag, attributes: string) =>
    /\scolor\s*=/.test(attributes) ? tag : `<svg color="${fill}"${attributes}>`,
  );

const NodeView = ({
  node,
  children,
}: {
  readonly node: AnyNode;
  readonly children: ReadonlyArray<AnyTree>;
}) => {
  const theme = useTheme();
  const { client } = useRenderer();
  const dispatch = useContext(DispatchContext);
  const send = (event: string, value?: string | boolean) => dispatch?.(event, value);
  switch (node.t) {
    case "Text":
      return (
        <StyledText
          style={node.p?.style}
          numberOfLines={node.p?.numberOfLines}
          selectable={node.p?.selectable}
        >
          <Children trees={children} />
        </StyledText>
      );
    case "View":
      return (
        <View style={resolveStyle(theme, node.p?.style)}>
          <Children trees={children} />
        </View>
      );
    case "ScrollView":
      return (
        <ScrollView
          horizontal={node.p?.horizontal ?? false}
          style={resolveStyle(theme, node.p?.style)}
        >
          <Children trees={children} />
        </ScrollView>
      );
    case "Pressable": {
      const { onPress, style, pressedStyle, label, disabled } = node.p;
      return (
        <Pressable
          role="button"
          disabled={disabled ?? false}
          {...(label === undefined ? {} : { "aria-label": label })}
          onPress={() => ("call" in onPress ? void client.call(onPress.call) : send(onPress.event))}
          style={({ pressed }) =>
            resolveStyle(theme, pressed ? { ...style, ...pressedStyle } : style)
          }
        >
          <Children trees={children} />
        </Pressable>
      );
    }
    case "Theme":
      return (
        <ThemeLayerProvider layer={node.p}>
          <Surface>
            <Children trees={children} />
          </Surface>
        </ThemeLayerProvider>
      );
    case "Subscribe":
      return <Subscription key={JSON.stringify(node.p)} call={node.p} Tree={TreeView} />;
    case "Device":
      return (
        <DeviceView key={`${node.p.module.sha256}:${node.p.export}`} node={node} Tree={TreeView} />
      );
    case "Image": {
      const { src, alt, width, height, style } = node.p;
      if (!("uri" in src))
        return <Placeholder text={gapText("an Image whose bytes a plugin sends")} />;
      return (
        <Image
          source={{ uri: src.uri }}
          alt={alt}
          style={[resolveStyle(theme, style), { width, height }]}
        />
      );
    }
    case "Svg": {
      const { xml, width, height } = node.p;
      const painted = inheriting(xml, color(theme, node.p.color ?? "$foreground"));
      return (
        <Image
          source={{ uri: `data:image/svg+xml;utf8,${encodeURIComponent(painted)}` }}
          style={{ width, height }}
        />
      );
    }
    case "ActivityIndicator":
      return (
        <ActivityIndicator
          size={node.p?.size ?? "small"}
          color={color(theme, node.p?.color ?? "$muted-foreground")}
        />
      );
    case "TextInput": {
      const { value, onChangeText, onSubmit, placeholder, multiline, secure, style } = node.p;
      return (
        <TextInput
          value={value}
          onChangeText={(text) => send(onChangeText.event, text)}
          onSubmitEditing={() => (onSubmit === undefined ? undefined : send(onSubmit.event, value))}
          placeholder={placeholder}
          placeholderTextColor={color(theme, "$muted-foreground")}
          multiline={multiline ?? false}
          secureTextEntry={secure ?? false}
          style={resolveStyle(theme, { ...topText, ...style })}
        />
      );
    }
    case "Switch":
      return (
        <Switch
          value={node.p.value}
          onValueChange={(value) => send(node.p.onChange.event, value)}
          disabled={node.p.disabled ?? false}
        />
      );
  }
};

export const TreeView = ({ tree }: { readonly tree: AnyTree }) => {
  const inText = useContext(InText);
  if (typeof tree === "string") return inText ? tree : <StyledText>{tree}</StyledText>;
  if (tree._tag === "Gap") return <Placeholder text={gapText(tree.what)} />;
  return <NodeView node={tree.node} children={tree.children} />;
};
