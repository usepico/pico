import * as Schema from "effect/Schema";

const kebab = "[a-z0-9]+(?:-[a-z0-9]+)*";
const tokenName = `${kebab}(?:\\.${kebab})?|${kebab}/${kebab}\\.${kebab}(?:\\.${kebab})*`;

export const TokenName = Schema.String.check(
  Schema.isPattern(new RegExp(`^(?:${tokenName})$`), {
    expected: "a token name, such as card, syntax.keyword or acme/notes.highlight",
  }),
);

export const ColorRef = Schema.TemplateLiteral(["$", Schema.String]).check(
  Schema.isPattern(new RegExp(`^\\$(?:${tokenName})$`), {
    expected: "a token reference, such as $card or $acme/notes.highlight",
  }),
);
export type ColorRef = typeof ColorRef.Type;

// The forms @react-native/normalize-colors 0.88.1 parses among hex, rgb(), rgba() and transparent.
const number = String.raw`[-+]?\d*\.?\d+`;
const rgbArgs = [
  String.raw`\(\s*${number}\s*,?\s*${number}\s*,?\s*${number}\s*\)`,
  String.raw`\(\s*${number}\s*,\s*${number}\s*,\s*${number}\s*,\s*${number}\s*\)`,
  String.raw`\(\s*${number}\s*,?\s*${number}\s*,?\s*${number}\s*/\s*${number}\s*\)`,
].join("|");
const hex = "#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})";

export const ColorLiteral = Schema.String.check(
  Schema.isPattern(new RegExp(`^(?:${hex}|rgba?(?:${rgbArgs})|transparent)$`), {
    expected: "a color React Native parses: hex, rgb(), rgba() or transparent",
  }),
);

export const Color = Schema.Union([ColorRef, ColorLiteral]);
export type Color = typeof Color.Type;
