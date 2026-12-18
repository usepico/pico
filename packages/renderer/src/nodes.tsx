import { useContext, useEffect, useState } from "react";
import { ActivityIndicator, Image, Switch, TextInput, View } from "react-native";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type { Call, Fetch, Modifiers, ViewStyle } from "@usepico/ui-api";
import { problemOf } from "./contain.tsx";
import { DispatchContext, OpenContext, useRenderer } from "./context.ts";
import { DeviceView, mountKey } from "./device.tsx";
import { Keys } from "./keys.tsx";
import { Press } from "./press.tsx";
import { type Measured, Scroll, type TreeProps } from "./scroll.tsx";
import { Subscription } from "./subscription.tsx";
import { Bleed, noBleed, Surface } from "./surface.tsx";
import { gapText, InText, Placeholder, StyledText, topText } from "./text.tsx";
import { color, resolveStyle, ThemeLayerProvider, useTheme } from "./theme.tsx";
import { type AnyNode, type AnyTree, reactKey } from "./tree.ts";

const Children = ({ trees }: { readonly trees: ReadonlyArray<AnyTree> }) => (
  <>
    {trees.map((tree, index) => (
      <TreeView key={reactKey(tree, index)} tree={tree} />
    ))}
  </>
);

const unopened = (call: Call) =>
  `Cannot open ${call.action}: no Device above this Pressable handles opens`;

// An SVG drawn as an image or by react-native-svg inherits no CSS color, so its root element
// carries the color its currentColor inherits, unless the SVG declares its own.
const inheriting = (xml: string, fill: string): string =>
  xml.replace(/<((?:[\w.-]+:)?svg)\b([^>]*)>/, (tag, name: string, attributes: string) =>
    /\scolor\s*=/.test(attributes) ? tag : `<${name} color="${fill}"${attributes}>`,
  );

type Loaded = { readonly _tag: "Showing" } | { readonly _tag: "Failed" };

// Its parent keys it by the URI, so another image starts afresh. It shows only data: URIs, so
// nothing it shows leaves the machine.
const LoadedImage = ({
  uri,
  alt,
  style,
  onLayout,
}: {
  readonly uri: string;
  readonly alt: string;
  readonly style: ReturnType<typeof resolveStyle>;
  readonly onLayout: Measured | undefined;
}) => {
  const [state, setState] = useState<Loaded>({ _tag: "Showing" });
  if (!uri.startsWith("data:"))
    return (
      <Placeholder
        text={`Cannot show the image "${alt}": its URI is not a data: URI, so it was not loaded`}
        onLayout={onLayout}
      />
    );
  if (state._tag === "Failed")
    return (
      <Placeholder
        text={`Cannot show the image "${alt}": its image data does not decode`}
        onLayout={onLayout}
      />
    );
  return (
    <Image
      source={{ uri }}
      aria-label={alt}
      onLayout={onLayout}
      style={style}
      onError={() => setState({ _tag: "Failed" })}
    />
  );
};

type Fetched =
  | { readonly _tag: "Loading" }
  | { readonly _tag: "Shown"; readonly uri: string }
  | { readonly _tag: "Failed"; readonly problem: string };

// Its parent keys it by the SHA-256, so another image mounts a new FetchedImage.
const FetchedImage = ({
  src,
  alt,
  style,
  onLayout,
}: {
  readonly src: Fetch;
  readonly alt: string;
  readonly style: ReturnType<typeof resolveStyle>;
  readonly onLayout: Measured | undefined;
}) => {
  const { modules } = useRenderer();
  const [state, setState] = useState<Fetched>({ _tag: "Loading" });
  useEffect(() => {
    let live = true;
    modules.image(src).then(
      (uri) => live && setState({ _tag: "Shown", uri }),
      (error: unknown) => live && setState({ _tag: "Failed", problem: problemOf(error) }),
    );
    return () => {
      live = false;
    };
  }, [modules]);
  switch (state._tag) {
    case "Loading":
      return <View style={style} onLayout={onLayout} />;
    case "Shown":
      return <LoadedImage uri={state.uri} alt={alt} style={style} onLayout={onLayout} />;
    case "Failed":
      return (
        <Placeholder
          text={`Cannot show the image "${alt}": ${state.problem}`}
          onLayout={onLayout}
        />
      );
  }
};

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
    case "View":
      return (
        <View onLayout={onLayout} style={resolveStyle(theme, node.p?.style)}>
          <Children trees={children} />
        </View>
      );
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
      const { onPress, style, pressedStyle, label, disabled } = node.p;
      const pressed = (modifiers: Modifiers) => {
        if ("call" in onPress) void client.call(onPress.call);
        else if ("event" in onPress) send(onPress.event, modifiers);
        else if (open === undefined) Effect.runSync(Effect.logWarning(unopened(onPress.open)));
        else open(onPress.open, modifiers);
      };
      return (
        <Press
          onPress={pressed}
          disabled={disabled ?? false}
          label={label}
          style={style}
          pressedStyle={pressedStyle}
          onLayout={onLayout}
        >
          <Children trees={children} />
        </Press>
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

export const TreeView = ({ tree, onLayout }: TreeProps) => {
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
