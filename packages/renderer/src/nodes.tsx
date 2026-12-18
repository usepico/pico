import { type ReactNode, useContext, useState } from "react";
import { ActivityIndicator, Platform, Switch, TextInput, View } from "react-native";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type { Call, Modifiers, ViewStyle } from "@usepico/ui-api";
import { DispatchContext, OpenContext, useRenderer } from "./context.ts";
import { DeviceView, mountKey } from "./device.tsx";
import { type Bound, type DragKit, Drags, DragTo, type Gestures, gesturesOf } from "./gestures.ts";
import { FetchedImage, LoadedImage } from "./image.tsx";
import { Keys } from "./keys.tsx";
import { Press } from "./press.tsx";
import { type Measured, Scroll, type TreeProps, useReported } from "./scroll.tsx";
import { Subscription } from "./subscription.tsx";
import { Bleed, noBleed, Surface } from "./surface.tsx";
import { gapText, InText, Placeholder, StyledText, topText } from "./text.tsx";
import { color, resolveStyle, ThemeLayerProvider, useTheme } from "./theme.tsx";
import { type AnyNode, type AnyTree, keyOf, reactKey } from "./tree.ts";

const Children = ({ trees }: { readonly trees: ReadonlyArray<AnyTree> }) => (
  <>
    {trees.map((tree, index) => (
      <TreeView key={reactKey(tree, index)} tree={tree} />
    ))}
  </>
);

const Gestured = ({
  kit,
  gestures,
  draw,
}: {
  readonly kit: DragKit;
  readonly gestures: Gestures;
  readonly draw: (bound: Bound) => ReactNode;
}) => draw(kit.useGestures(gestures));

const hovering = (hoverStyle: ViewStyle | undefined, setHovered: (hovered: boolean) => void) =>
  Platform.OS === "web" && hoverStyle !== undefined
    ? { onPointerEnter: () => setHovered(true), onPointerLeave: () => setHovered(false) }
    : {};

const unopened = (call: Call) =>
  `Cannot open ${call.action}: no Device above this Pressable handles opens`;

// An SVG drawn as an image or by react-native-svg inherits no CSS color, so its root element
// carries the color its currentColor inherits, unless the SVG declares its own.
const inheriting = (xml: string, fill: string): string =>
  xml.replace(/<((?:[\w.-]+:)?svg)\b([^>]*)>/, (tag, name: string, attributes: string) =>
    /\scolor\s*=/.test(attributes) ? tag : `<${name} color="${fill}"${attributes}>`,
  );

// React Native lays a ScrollView's children out through its content container, and rejects these
// keys on the ScrollView's own style.
const contentLayout = (style: ViewStyle | undefined) => {
  const { alignItems, justifyContent, ...own } = style ?? {};
  return {
    own,
    content: {
      ...(alignItems === undefined ? {} : { alignItems }),
      ...(justifyContent === undefined ? {} : { justifyContent }),
    },
  };
};

const NodeView = ({
  node,
  children,
  onLayout,
}: {
  readonly node: AnyNode;
  readonly children: ReadonlyArray<AnyTree>;
  readonly onLayout: Measured | undefined;
}) => {
  const theme = useTheme();
  const { client, Svg } = useRenderer();
  const drag = useContext(Drags);
  const [hovered, setHovered] = useState(false);
  const dispatch = useContext(DispatchContext);
  const open = useContext(OpenContext);
  const send = (event: string, value?: Schema.Json) => dispatch?.(event, value);
  switch (node.t) {
    case "Text":
      return (
        <StyledText
          onLayout={onLayout}
          style={node.p?.style}
          numberOfLines={node.p?.numberOfLines}
          selectable={node.p?.selectable}
        >
          <Children trees={children} />
        </StyledText>
      );
    case "View": {
      const { style, hoverStyle } = node.p ?? {};
      if (hovered && hoverStyle === undefined) setHovered(false);
      const inner = <Children trees={children} />;
      const draw = (bound: Bound | undefined) => (
        <View
          ref={bound?.ref}
          onPointerDown={bound?.onPointerDown}
          onLayout={onLayout}
          style={resolveStyle(theme, hovered ? { ...style, ...hoverStyle } : style)}
          {...hovering(hoverStyle, setHovered)}
        >
          {inner}
        </View>
      );
      const gestures = node.p === undefined ? undefined : gesturesOf(node.p);
      const drawn =
        drag === undefined || gestures === undefined ? (
          draw(undefined)
        ) : (
          <Gestured kit={drag} gestures={gestures} draw={draw} />
        );
      const onDrag = node.p !== undefined && "onDrag" in node.p ? node.p.onDrag : undefined;
      return onDrag === undefined ? (
        drawn
      ) : (
        <DragTo.Provider value={onDrag.event}>{drawn}</DragTo.Provider>
      );
    }
    case "ScrollView": {
      const { own, content } = contentLayout(node.p?.style);
      return (
        <Scroll
          horizontal={node.p?.horizontal ?? false}
          reveal={node.p?.reveal}
          style={resolveStyle(theme, own)}
          contentStyle={resolveStyle(theme, content)}
          onLayout={onLayout}
          trees={children}
          Tree={TreeView}
        />
      );
    }
    case "Pressable": {
      const { onPress, style, pressedStyle, hoverStyle, label, disabled } = node.p;
      const pressed = (modifiers: Modifiers) => {
        if ("call" in onPress) void client.call(onPress.call);
        else if ("event" in onPress) send(onPress.event, modifiers);
        else if (open === undefined) Effect.runSync(Effect.logWarning(unopened(onPress.open)));
        else open(onPress.open, modifiers);
      };
      const inner = <Children trees={children} />;
      const draw = (bound: Bound | undefined) => (
        <Press
          onPress={pressed}
          disabled={disabled ?? false}
          label={label}
          style={style}
          pressedStyle={pressedStyle}
          hoverStyle={hoverStyle}
          bound={bound}
          onLayout={onLayout}
        >
          {inner}
        </Press>
      );
      const gestures = gesturesOf(node.p);
      return drag === undefined || gestures === undefined ? (
        draw(undefined)
      ) : (
        <Gestured kit={drag} gestures={gestures} draw={draw} />
      );
    }
    case "Theme":
      return (
        <ThemeLayerProvider layer={node.p}>
          <Surface onLayout={onLayout}>
            <Children trees={children} />
          </Surface>
        </ThemeLayerProvider>
      );
    case "Subscribe":
      return (
        <Subscription
          key={JSON.stringify(node.p)}
          call={node.p}
          Tree={TreeView}
          onLayout={onLayout}
        />
      );
    case "Device":
      return <DeviceView key={mountKey(node)} node={node} Tree={TreeView} onLayout={onLayout} />;
    case "Keys":
      return (
        <Keys bindings={node.p.bindings} onLayout={onLayout}>
          <Children trees={children} />
        </Keys>
      );
    case "Image": {
      const { src, alt, width, height, style } = node.p;
      const sized = resolveStyle(theme, {
        ...style,
        ...(width === undefined ? {} : { width }),
        ...(height === undefined ? {} : { height }),
      });
      if (!("uri" in src))
        return (
          <FetchedImage key={src.sha256} src={src} alt={alt} style={sized} onLayout={onLayout} />
        );
      return (
        <LoadedImage key={src.uri} uri={src.uri} alt={alt} style={sized} onLayout={onLayout} />
      );
    }
    case "Svg": {
      const { xml, width, height } = node.p;
      const painted = inheriting(xml, color(theme, node.p.color ?? "$foreground"));
      return <Svg xml={painted} width={width} height={height} onLayout={onLayout} />;
    }
    case "ActivityIndicator":
      return (
        <ActivityIndicator
          onLayout={onLayout}
          size={node.p?.size ?? "small"}
          color={color(theme, node.p?.color ?? "$muted-foreground")}
        />
      );
    case "TextInput": {
      const { value, onChangeText, onSubmit, placeholder, multiline, secure, autoFocus, style } =
        node.p;
      return (
        <TextInput
          onLayout={onLayout}
          autoFocus={autoFocus ?? false}
          value={value}
          onChangeText={(text) => send(onChangeText.event, text)}
          onSubmitEditing={({ nativeEvent }) =>
            onSubmit === undefined ? undefined : send(onSubmit.event, nativeEvent.text)
          }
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
          onLayout={onLayout}
          value={node.p.value}
          onValueChange={(value) => send(node.p.onChange.event, value)}
          disabled={node.p.disabled ?? false}
        />
      );
  }
};

export const TreeView = ({ tree, onLayout: measured }: TreeProps) => {
  const onLayout = useReported(keyOf(tree), measured);
  const inText = useContext(InText);
  const bleed = useContext(Bleed);
  if (typeof tree === "string")
    return inText ? tree : <StyledText onLayout={onLayout}>{tree}</StyledText>;
  if (tree._tag === "Gap") return <Placeholder text={gapText(tree.what)} onLayout={onLayout} />;
  return (
    <Bleed.Provider value={tree.node.t === "Theme" ? bleed : noBleed}>
      <NodeView node={tree.node} children={tree.children} onLayout={onLayout} />
    </Bleed.Provider>
  );
};
