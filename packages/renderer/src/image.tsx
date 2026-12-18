import { useEffect, useState } from "react";
import { Image, View } from "react-native";
import type { Fetch } from "@usepico/ui-api";
import { problemOf } from "./contain.tsx";
import { useRenderer } from "./context.ts";
import type { Measured } from "./scroll.tsx";
import { Placeholder } from "./text.tsx";
import type { resolveStyle } from "./theme.tsx";

type Loaded = { readonly _tag: "Showing" } | { readonly _tag: "Failed" };

// Its parent keys it by the URI, so another image starts afresh. It shows only data: URIs, so
// nothing it shows leaves the machine.
export const LoadedImage = ({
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
export const FetchedImage = ({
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
