import { Image, type LayoutChangeEvent } from "react-native";

export interface SvgProps {
  readonly xml: string;
  readonly width: number;
  readonly height: number;
  readonly onLayout?: ((event: LayoutChangeEvent) => void) | undefined;
}

// The web draws an SVG as an image of its markup. React Native's Image decodes no SVG, so a native
// shell gives Roots a component of its own.
export const SvgImage = ({ xml, width, height, onLayout }: SvgProps) => (
  <Image
    onLayout={onLayout}
    source={{ uri: `data:image/svg+xml;utf8,${encodeURIComponent(xml)}` }}
    style={{ width, height }}
  />
);
