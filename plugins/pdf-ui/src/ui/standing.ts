import * as Schema from "effect/Schema";

// What a document is drawn without, as a data file of pdf.js cannot be had. comes says that pico has the file, and the
// pages are drawn again once it answers.
const Lack = Schema.Struct({ what: Schema.Literals(["text", "pictures"]), comes: Schema.Boolean });
export type Lack = typeof Lack.Type;

// What is on screen: nothing yet, pages, or the reason why there are none. The pages are those of the bytes given last,
// or, when they are outdated, of bytes given before, because the last ones cannot be shown. cut says that the end of
// the file is not there.
export const Standing = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("opening") }),
  Schema.Struct({
    kind: Schema.Literal("shown"),
    outdated: Schema.Boolean,
    cut: Schema.Boolean,
    lacks: Schema.Array(Lack),
  }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    why: Schema.Literals(["protected", "broken", "empty"]),
  }),
]);
export type Standing = typeof Standing.Type;

const refusals = {
  protected: "This PDF is password protected, so it is not shown.",
  broken: "This PDF cannot be shown because it contains errors.",
  empty: "This PDF has no pages.",
} as const;

const missing = {
  text: ["Some text in this PDF is missing.", "a font file"],
  pictures: ["Some pictures in this PDF are missing.", "a decoder"],
} as const;

export const linesOf = (standing: Standing): ReadonlyArray<string> => {
  if (standing.kind === "opening") return [];
  if (standing.kind === "refused") return [refusals[standing.why]];
  const { outdated, cut, lacks } = standing;
  return [
    ...(outdated
      ? [
          "This PDF changed and the new version cannot be shown because it contains errors. This is the last version that could be shown.",
        ]
      : []),
    ...(cut ? ["This PDF contains errors, so some of it may be missing."] : []),
    ...lacks.map(({ what, comes }) => {
      const [said, file] = missing[what];
      return comes
        ? `${said} It needs ${file} that this device gets when connected to pico.`
        : said;
    }),
  ];
};
