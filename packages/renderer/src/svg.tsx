import { Image } from "react-native";

export interface SvgProps {
  readonly xml: string;
  readonly width: number;
  readonly height: number;
}

// The web draws an SVG as an image of its markup. React Native's Image decodes no SVG, so a native
// shell gives Roots a component of its own.
export const SvgImage = ({ xml, width, height }: SvgProps) => (
  <Image
    source={{ uri: `data:image/svg+xml;utf8,${encodeURIComponent(xml)}` }}
    style={{ width, height }}
  />
);
