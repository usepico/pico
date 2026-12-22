import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import {
  type CssColor,
  type Declaration,
  type Rule,
  type Selector,
  type SelectorComponent,
  type TokenOrValue,
  transform,
} from "lightningcss";

export interface ModuleCss {
  readonly classes: Readonly<Record<string, string>>;
  readonly code: string;
}

export const cssFile = /\.css$/iu;

export const moduleCssFile = /\.module\.css$/iu;

export const plainCssProblem = (file: string, importedAt: string) =>
  `${importedAt} imports ${file}, which is plain CSS and would style all of pico; a UI may import only CSS Modules, so name it *.module.css`;

export const importLine = (source: string, specifier: string): number => {
  const index = ['"', "'", "`"]
    .map((quote) => source.indexOf(`${quote}${specifier}${quote}`))
    .filter((i) => i >= 0)
    .reduce((min, i) => Math.min(min, i), Number.POSITIVE_INFINITY);
  return Number.isFinite(index) ? source.slice(0, index).split("\n").length : 1;
};

const allowedAtRules = "@media, @container, @supports, @keyframes and @starting-style";

const atRuleNames: Readonly<Record<string, string>> = {
  "layer-block": "@layer",
  "layer-statement": "@layer",
  "moz-document": "@-moz-document",
  nesting: "@nest",
};

const allowedRules = new Set<Rule["type"]>([
  "style",
  "nested-declarations",
  "media",
  "container",
  "supports",
  "keyframes",
  "starting-style",
]);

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

const isNamedColor = (name: string) =>
  namedColors.has(name) || (name.startsWith("-apple-system-") && !appleTextStyle.test(name));

// Identifiers in these properties name other properties, such as `transition: background 1s`.
const namesProperties = new Set(["transition", "transition-property", "will-change"]);

const propertyName = (declaration: Declaration): string => {
  switch (declaration.property) {
    case "custom":
      return declaration.value.name;
    case "unparsed":
      return declaration.value.propertyId.property;
    default:
      return declaration.property;
  }
};

const colorRule =
  "use a whole theme variable such as var(--foreground) or var(--primary), color-mix() of those for tints and alpha, transparent or currentColor, so the plugin follows pico's theme";

const assetRule = "a UI bundle ships no assets, so plugin CSS cannot load files";

const hex = (channel: number) => Math.round(channel).toString(16).padStart(2, "0");

const colorText = (color: CssColor): string => {
  if (typeof color === "string") return color;
  switch (color.type) {
    case "rgb":
      return `#${hex(color.r)}${hex(color.g)}${hex(color.b)}${color.alpha === 1 ? "" : hex(color.alpha * 255)}`;
    default:
      return `${color.type}(…)`;
  }
};

const themeSafe = (color: CssColor) =>
  typeof color !== "string" &&
  (color.type === "currentcolor" ||
    (color.type === "rgb" && color.r === 0 && color.g === 0 && color.b === 0 && color.alpha === 0));

const colorFunctions = new Set([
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

const colorFunctionProblem = (name: string) =>
  `the color function ${name}() builds a color from channels; ${colorRule}`;

const mixSyntax = new Set(["white-space", "comma", "ident", "percentage"]);

const foreignMixArgument = (argument: TokenOrValue): boolean => {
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

const unresolvedColors = (value: unknown): ReadonlyArray<string> => {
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

const combinators: Readonly<Record<string, string>> = {
  descendant: " ",
  child: " > ",
  "next-sibling": " + ",
  "later-sibling": " ~ ",
};

const componentText = (component: SelectorComponent): string => {
  switch (component.type) {
    case "combinator":
      return combinators[component.value] ?? ` ${component.value} `;
    case "universal":
      return "*";
    case "type":
      return component.name;
    case "id":
      return `#${component.name}`;
    case "class":
      return `.${component.name}`;
    case "nesting":
      return "&";
    case "attribute":
      return `[${component.name}]`;
    case "pseudo-class": {
      const nested = nestedSelectors(component);
      return nested.length === 0
        ? `:${component.kind}`
        : `:${component.kind}(${nested.map(selectorText).join(", ")})`;
    }
    case "pseudo-element":
      return `::${component.kind}`;
    default:
      return "";
  }
};

const selectorText = (selector: Selector): string => selector.map(componentText).join("");

function nestedSelectors(component: SelectorComponent): ReadonlyArray<Selector> {
  if (component.type === "pseudo-element") {
    return "selector" in component ? [component.selector] : [];
  }
  if (component.type !== "pseudo-class") return [];
  switch (component.kind) {
    case "not":
    case "where":
    case "is":
    case "any":
    case "has":
      return component.selectors;
    case "host":
      return component.selectors === null || component.selectors === undefined
        ? []
        : [component.selectors];
    case "nth-child":
    case "nth-last-child":
      return component.of ?? [];
    case "local":
    case "global":
      return [component.selector];
    default:
      return [];
  }
}

const reachesHost = (selector: Selector): string | undefined => {
  for (const component of selector) {
    if (component.type === "type" && ["html", "body"].includes(component.name.toLowerCase())) {
      return component.name.toLowerCase();
    }
    if (component.type === "pseudo-class" && component.kind === "root") return ":root";
    if (component.type === "pseudo-class" && component.kind === "global") return ":global()";
    for (const inner of nestedSelectors(component)) {
      const found = reachesHost(inner);
      if (found !== undefined) return found;
    }
  }
  return undefined;
};

const staysInside = new Set(["descendant", "child"]);

type Subject =
  | { readonly _tag: "Local" }
  | { readonly _tag: "NoClass" }
  | { readonly _tag: "Beside"; readonly combinator: string };

const subjectOf = (selector: Selector, nested: boolean): Subject => {
  let subject: Subject = { _tag: "NoClass" };
  for (const component of selector) {
    if (component.type === "class" || (nested && component.type === "nesting")) {
      subject = { _tag: "Local" };
    } else if (
      component.type === "combinator" &&
      subject._tag === "Local" &&
      !staysInside.has(component.value)
    ) {
      subject = { _tag: "Beside", combinator: componentText(component).trim() };
    }
  }
  return subject;
};

const protoClass = (selector: Selector): boolean =>
  selector.some(
    (component) =>
      (component.type === "class" && component.name === "__proto__") ||
      nestedSelectors(component).some(protoClass),
  );

const isPosition = (value: unknown): value is { readonly line: number; readonly column: number } =>
  Predicate.hasProperty(value, "line") &&
  Predicate.isNumber(value.line) &&
  Predicate.hasProperty(value, "column") &&
  Predicate.isNumber(value.column);

const locOf = (rule: Rule) => {
  const value: unknown = "value" in rule ? rule.value : undefined;
  return Predicate.hasProperty(value, "loc") && isPosition(value.loc) ? value.loc : undefined;
};

const atRuleName = (rule: Rule) =>
  rule.type === "unknown" ? `@${rule.value.name}` : (atRuleNames[rule.type] ?? `@${rule.type}`);

const classPattern = (plugin: string, file: string) =>
  `${plugin.replace(/^@/u, "").replaceAll(/[^\w-]/gu, "_")}__${new Bun.CryptoHasher("sha256").update(`${plugin}\0${file}`).digest("hex").slice(0, 16)}_[local]`;

const protoRule = "the name __proto__ cannot be a property of the styles object; rename it";

export const compileModuleCss = (
  plugin: string,
  file: string,
  source: string,
): Result.Result<ModuleCss, ReadonlyArray<string>> => {
  const problems: Array<string> = [];
  const rules: Array<Rule> = [];
  const properties: Array<string> = [];
  const at = (line: number, column: number) => `${file}:${line}:${column}`;
  const here = () => {
    const loc = rules.findLast((rule) => locOf(rule) !== undefined);
    const found = loc === undefined ? undefined : locOf(loc);
    // lightningcss counts rule lines from 0, and url and error lines from 1.
    return found === undefined ? file : at(found.line + 1, found.column);
  };
  let result: ReturnType<typeof transform>;
  try {
    result = transform({
      filename: file,
      code: new TextEncoder().encode(source),
      minify: true,
      cssModules: { pattern: classPattern(plugin, file) },
      visitor: {
        Rule: (rule) => {
          rules.push(rule);
          if (rule.type === "keyframes" && rule.value.name.value === "__proto__") {
            problems.push(`${here()}: @keyframes __proto__: ${protoRule}`);
          }
          if (!allowedRules.has(rule.type)) {
            problems.push(
              `${here()}: ${atRuleName(rule)} is not allowed in plugin CSS; it may use only ${allowedAtRules}`,
            );
          }
        },
        RuleExit: () => {
          rules.pop();
        },
        Selector: (selector) => {
          const text = selectorText(selector);
          const host = reachesHost(selector);
          if (host !== undefined) {
            problems.push(
              `${here()}: the selector "${text}" uses ${host}, which reaches outside this plugin`,
            );
            return;
          }
          if (protoClass(selector)) {
            problems.push(
              `${here()}: the selector "${text}" uses the class .__proto__: ${protoRule}`,
            );
          }
          const nested = rules.filter((rule) => rule.type === "style").length > 1;
          const subject = subjectOf(selector, nested);
          if (subject._tag === "NoClass") {
            problems.push(
              `${here()}: the selector "${text}" has no class of its own outside :not(), :is(), :where() and :has(), so it could match pico's or another plugin's elements; add a class from this file`,
            );
          } else if (subject._tag === "Beside") {
            problems.push(
              `${here()}: the selector "${text}" ends after "${subject.combinator}" on an element with no class of its own, so it could match pico's elements beside this plugin's; give that element a class from this file`,
            );
          }
        },
        Color: (color) => {
          if (!themeSafe(color)) {
            problems.push(`${here()}: the color ${colorText(color)} is a literal; ${colorRule}`);
          }
        },
        Declaration: (declaration) => {
          properties.push(propertyName(declaration).toLowerCase());
          if (declaration.property === "composes" && declaration.value.from != null) {
            const { from, loc, names } = declaration.value;
            problems.push(
              `${at(loc.line, loc.column)}: composes ${names.join(" ")} from ${from.type === "file" ? from.value : from.type}; composes may name only classes in the same file`,
            );
          }
          for (const name of unresolvedColors(declaration)) {
            problems.push(`${here()}: ${colorFunctionProblem(name)}`);
          }
        },
        DeclarationExit: () => {
          properties.pop();
        },
        Token: {
          ident: (token) => {
            const property = properties.at(-1);
            if (property !== undefined && namesProperties.has(property)) return;
            if (isNamedColor(token.value.toLowerCase())) {
              problems.push(`${here()}: the color ${token.value} is a literal; ${colorRule}`);
            }
          },
        },
        Url: (url) => {
          problems.push(`${at(url.loc.line, url.loc.column)}: url(${url.url}): ${assetRule}`);
        },
        Image: (image) => {
          if (image.type === "image-set") problems.push(`${here()}: image-set(): ${assetRule}`);
        },
        Function: (fn) => {
          const name = fn.name.toLowerCase();
          if (/^(?:-webkit-)?image-set$|^src$|^url$/u.test(name)) {
            problems.push(`${here()}: ${name}(): ${assetRule}`);
          }
          if (colorFunctions.has(name)) problems.push(`${here()}: ${colorFunctionProblem(name)}`);
          if (
            name === "attr" &&
            fn.arguments.some(
              (argument) =>
                argument.type === "function" && argument.value.name.toLowerCase() === "type",
            )
          ) {
            problems.push(
              `${here()}: attr() with type() reads a value such as a color from the page; plugin CSS may use attr() only to read text, as in content: attr(data-label)`,
            );
          }
          if (name === "color-mix" && fn.arguments.some(foreignMixArgument)) {
            problems.push(
              `${here()}: color-mix() may mix only theme variables, transparent, currentColor and other color-mix() with percentages; ${colorRule}`,
            );
          }
        },
      },
    });
  } catch (error) {
    const loc = Predicate.hasProperty(error, "loc") ? error.loc : undefined;
    const where = isPosition(loc) ? at(loc.line, loc.column) : file;
    return Result.fail([`${where}: ${error instanceof Error ? error.message : String(error)}`]);
  }
  const classes: Record<string, string> = {};
  for (const [local, { name, composes }] of Object.entries(result.exports ?? {})) {
    classes[local] = [
      name,
      ...composes.flatMap((each) => (each.type === "local" ? [each.name] : [])),
    ].join(" ");
  }
  return problems.length > 0
    ? Result.fail([...new Set(problems)])
    : Result.succeed({ classes, code: new TextDecoder().decode(result.code) });
};
