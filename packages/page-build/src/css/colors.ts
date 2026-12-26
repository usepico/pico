import * as Predicate from "effect/Predicate";
import type { CssColor, TokenOrValue } from "lightningcss";

const namedColors = new Set(
  [
    "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet",
    "brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan",
    "darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta",
    "darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue",
    "darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey",
    "dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray",
    "green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush",
    "lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray",
    "lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray",
    "lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon",
    "mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue",
    "mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin",
    "navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen",
    "paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple",
    "rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna",
    "silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle",
    "tomato turquoise violet wheat white whitesmoke yellow yellowgreen",
    "accentcolor accentcolortext activetext buttonborder buttonface buttontext canvas canvastext",
    "field fieldtext graytext highlight highlighttext linktext mark marktext selecteditem",
    "selecteditemtext visitedtext",
    "activeborder activecaption appworkspace background buttonhighlight buttonshadow captiontext",
    "inactiveborder inactivecaption inactivecaptiontext infobackground infotext menu menutext",
    "scrollbar threeddarkshadow threedface threedhighlight threedlightshadow threedshadow window",
    "windowframe windowtext",
    "-webkit-link -webkit-activelink -webkit-text -webkit-focus-ring-color",
    "-apple-wireless-playback-target-active",
    "-moz-activehyperlinktext -moz-buttondefault -moz-buttonhoverface -moz-buttonhovertext",
    "-moz-buttontext -moz-cellhighlight -moz-cellhighlighttext -moz-combobox -moz-comboboxtext",
    "-moz-default-background-color -moz-default-color -moz-dialog -moz-dialogtext",
    "-moz-dragtargetzone -moz-eventreerow -moz-field -moz-fieldtext -moz-html-cellhighlight",
    "-moz-html-cellhighlighttext -moz-hyperlinktext -moz-menubarhovertext -moz-menubartext",
    "-moz-menuhover -moz-menuhovertext -moz-nativehyperlinktext -moz-oddtreerow",
    "-moz-visitedhyperlinktext",
  ]
    .join(" ")
    .split(" "),
);

const appleTextStyle =
  /^-apple-system-(?:short-|tall-)?(?:headline|body|subheadline|footnote|caption[12]|title[0-4])$/u;

export const isNamedColor = (name: string) =>
  namedColors.has(name) || (name.startsWith("-apple-system-") && !appleTextStyle.test(name));

// Identifiers in these properties name other properties, such as `transition: background 1s`.
export const colorRule =
  "use a whole theme variable such as var(--foreground) or var(--primary), color-mix() of those for tints and alpha, transparent or currentColor, so the plugin follows pico's theme";

const hex = (channel: number) => Math.round(channel).toString(16).padStart(2, "0");

export const colorText = (color: CssColor): string => {
  if (typeof color === "string") return color;
  switch (color.type) {
    case "rgb":
      return `#${hex(color.r)}${hex(color.g)}${hex(color.b)}${color.alpha === 1 ? "" : hex(color.alpha * 255)}`;
    default:
      return `${color.type}(…)`;
  }
};

export const themeSafe = (color: CssColor) =>
  typeof color !== "string" &&
  (color.type === "currentcolor" ||
    (color.type === "rgb" && color.r === 0 && color.g === 0 && color.b === 0 && color.alpha === 0));

export const colorFunctions = new Set([
  "rgb",
  "rgba",
  "hsl",
  "hsla",
  "hwb",
  "lab",
  "lch",
  "oklab",
  "oklch",
  "color",
  "light-dark",
  "device-cmyk",
  "contrast-color",
  "color-contrast",
]);

export const colorFunctionProblem = (name: string) =>
  `the color function ${name}() builds a color from channels; ${colorRule}`;

const mixSyntax = new Set(["white-space", "comma", "ident", "percentage"]);

export const foreignMixArgument = (argument: TokenOrValue): boolean => {
  switch (argument.type) {
    case "token":
      return !mixSyntax.has(argument.value.type);
    case "function":
      return (
        argument.value.name.toLowerCase() !== "color-mix" &&
        !colorFunctions.has(argument.value.name.toLowerCase())
      );
    case "var":
    case "color":
    case "unresolved-color":
      return false;
    default:
      return true;
  }
};

export const unresolvedColors = (value: unknown): ReadonlyArray<string> => {
  if (Array.isArray(value)) return value.flatMap(unresolvedColors);
  if (!Predicate.isObject(value)) return [];
  const own =
    Predicate.hasProperty(value, "type") &&
    value.type === "unresolved-color" &&
    Predicate.hasProperty(value, "value") &&
    Predicate.hasProperty(value.value, "type") &&
    Predicate.isString(value.value.type)
      ? [value.value.type]
      : [];
  return [...own, ...Object.values(value).flatMap(unresolvedColors)];
};
