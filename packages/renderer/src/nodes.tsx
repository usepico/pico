import { useContext, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  Switch,
  TextInput,
  View,
} from "react-native";
import type { Fetch, ViewStyle } from "@usepico/ui-api";
import { problemOf } from "./contain.tsx";
import { DispatchContext, useRenderer } from "./context.ts";
import { DeviceView } from "./device.tsx";
import { Subscription } from "./subscription.tsx";
import { Bleed, noBleed, Surface } from "./surface.tsx";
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
}: {
  readonly uri: string;
  readonly alt: string;
  readonly style: ReturnType<typeof resolveStyle>;
}) => {
  const [state, setState] = useState<Loaded>({ _tag: "Showing" });
  if (!uri.startsWith("data:"))
    return (
      <Placeholder
        text={`Cannot show the image "${alt}": its URI is not a data: URI, so it was not loaded`}
      />
    );
  if (state._tag === "Failed")
    return <Placeholder text={`Cannot show the image "${alt}": its image data does not decode`} />;
  return (
    <Image
      source={{ uri }}
      aria-label={alt}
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
}: {
  readonly src: Fetch;
  readonly alt: string;
  readonly style: ReturnType<typeof resolveStyle>;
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
      return <View style={style} />;
    case "Shown":
      return <LoadedImage uri={state.uri} alt={alt} style={style} />;
    case "Failed":
      return <Placeholder text={`Cannot show the image "${alt}": ${state.problem}`} />;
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
}: {
  readonly node: AnyNode;
  readonly children: ReadonlyArray<AnyTree>;
}) => {
  const theme = useTheme();
  const { client, Svg } = useRenderer();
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
    case "ScrollView": {
      const { own, content } = contentLayout(node.p?.style);
      return (
        <ScrollView
          horizontal={node.p?.horizontal ?? false}
          style={resolveStyle(theme, own)}
          contentContainerStyle={resolveStyle(theme, content)}
        >
          <Children trees={children} />
        </ScrollView>
      );
    }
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
      const sized = resolveStyle(theme, {
        ...style,
        ...(width === undefined ? {} : { width }),
        ...(height === undefined ? {} : { height }),
      });
      if (!("uri" in src))
        return <FetchedImage key={src.sha256} src={src} alt={alt} style={sized} />;
      return <LoadedImage key={src.uri} uri={src.uri} alt={alt} style={sized} />;
    }
    case "Svg": {
      const { xml, width, height } = node.p;
      const painted = inheriting(xml, color(theme, node.p.color ?? "$foreground"));
      return <Svg xml={painted} width={width} height={height} />;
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
          value={node.p.value}
          onValueChange={(value) => send(node.p.onChange.event, value)}
          disabled={node.p.disabled ?? false}
        />
      );
  }
};

export const TreeView = ({ tree }: { readonly tree: AnyTree }) => {
  const inText = useContext(InText);
  const bleed = useContext(Bleed);
  if (typeof tree === "string") return inText ? tree : <StyledText>{tree}</StyledText>;
  if (tree._tag === "Gap") return <Placeholder text={gapText(tree.what)} />;
  return (
    <Bleed.Provider value={tree.node.t === "Theme" ? bleed : noBleed}>
      <NodeView node={tree.node} children={tree.children} />
    </Bleed.Provider>
  );
};
