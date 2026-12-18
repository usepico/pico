import { type ComponentType, useMemo } from "react";
import { Placeholder, type SvgProps } from "@usepico/renderer";

// An element of an SVG as react-native-svg's parser reads it, with its attributes camelCased.
export interface SvgElement {
  readonly tag: string;
  readonly props: Readonly<Record<string, unknown>>;
  readonly children: ReadonlyArray<SvgElement | string>;
}

// What the phone draws SVGs with: parse gives inspect the root element of markup that has one, and
// throws on markup that does not parse.
export interface PhoneSvg {
  readonly parse: (xml: string, inspect: (root: SvgElement) => void) => void;
  readonly Draw: ComponentType<SvgProps>;
}

const local = (value: unknown) =>
  typeof value === "string" && (value.startsWith("#") || value.startsWith("data:"));

// react-native-svg's <image> loads its href or xlinkHref.
const externalReference = (element: SvgElement): string | undefined => {
  for (const [name, value] of Object.entries(element.props))
    if (/href/iu.test(name) && !local(value)) return String(value);
  for (const child of element.children) {
    if (typeof child === "string") continue;
    const found = externalReference(child);
    if (found !== undefined) return found;
  }
  return undefined;
};

type Checked =
  | { readonly _tag: "Local" }
  | { readonly _tag: "External"; readonly reference: string }
  | { readonly _tag: "Unparsed"; readonly problem: string };

const check = (svg: PhoneSvg, xml: string): Checked => {
  try {
    let inspected: { readonly reference: string | undefined } | undefined;
    svg.parse(xml, (root) => {
      inspected = { reference: externalReference(root) };
    });
    if (inspected === undefined) return { _tag: "Unparsed", problem: "it holds no element" };
    const { reference } = inspected;
    return reference === undefined ? { _tag: "Local" } : { _tag: "External", reference };
  } catch (error) {
    return { _tag: "Unparsed", problem: error instanceof Error ? error.message : String(error) };
  }
};

// Draws an SVG that refers only to its own elements and data: URIs, so nothing it draws leaves the
// phone.
export const localSvg = (svg: PhoneSvg) => (props: SvgProps) => {
  const checked = useMemo(() => check(svg, props.xml), [props.xml]);
  if (checked._tag === "External")
    return (
      <Placeholder
        text={`Cannot show an SVG: it refers to "${checked.reference}", which is not a data: URI or a #id in the SVG, so it was not drawn`}
        onLayout={props.onLayout}
      />
    );
  if (checked._tag === "Unparsed")
    return (
      <Placeholder
        text={`Cannot show an SVG: its markup does not parse: ${checked.problem}`}
        onLayout={props.onLayout}
      />
    );
  return <svg.Draw {...props} />;
};
