import * as Schema from "effect/Schema";

const kebab = "[a-z0-9]+(?:-[a-z0-9]+)*";
const tokenName = `${kebab}(?:\\.${kebab})?|${kebab}/${kebab}\\.${kebab}(?:\\.${kebab})*`;

export const TokenName = Schema.String.check(
  Schema.isPattern(new RegExp(`^(?:${tokenName})$`), {
    expected: "a token name, such as card, syntax.keyword or acme/notes.highlight",
  }),
);

const ColorRef = Schema.TemplateLiteral(["$", Schema.String]).check(
  Schema.isPattern(new RegExp(`^\\$(?:${tokenName})$`), {
    expected: "a token reference, such as $card or $acme/notes.highlight",
  }),
);

// The forms @react-native/normalize-colors 0.88.1 parses among hex, rgb(), rgba() and transparent.
// Its own `\d*\.?\d+` and `,?` let a digit run split many ways, which backtracks polynomially.
const number = String.raw`[-+]?(?:\d+(?:\.\d+)?|\.\d+)`;
const separator = String.raw`(?:\s*,\s*|\s+)`;
const rgbArgs = [
  String.raw`\(\s*${number}${separator}${number}${separator}${number}\s*\)`,
  String.raw`\(\s*${number}\s*,\s*${number}\s*,\s*${number}\s*,\s*${number}\s*\)`,
  String.raw`\(\s*${number}${separator}${number}${separator}${number}\s*/\s*${number}\s*\)`,
].join("|");
const hex = "#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})";

const ColorLiteral = Schema.String.check(
  Schema.isPattern(new RegExp(`^(?:${hex}|rgba?(?:${rgbArgs})|transparent)$`), {
    expected: "a color React Native parses: hex, rgb(), rgba() or transparent",
  }),
);

export const Color = Schema.Union([ColorRef, ColorLiteral]);
export type Color = typeof Color.Type;
