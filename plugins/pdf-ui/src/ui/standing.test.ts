import { expect, it } from "vitest";
import { linesOf, type Standing } from "@usepico/pdf-ui/testing";

const shown = { kind: "shown", outdated: false, cut: false, lacks: [] } as const;

const cases: ReadonlyArray<readonly [Standing, ReadonlyArray<string>]> = [
  [{ kind: "opening" }, []],
  [shown, []],
  [{ kind: "refused", why: "protected" }, ["This PDF is password protected, so it is not shown."]],
  [{ kind: "refused", why: "broken" }, ["This PDF cannot be shown because it contains errors."]],
  [{ kind: "refused", why: "empty" }, ["This PDF has no pages."]],
  [
    { ...shown, outdated: true },
    [
      "This PDF changed and the new version cannot be shown because it contains errors. This is the last version that could be shown.",
    ],
  ],
  [{ ...shown, cut: true }, ["This PDF contains errors, so some of it may be missing."]],
  [
    { ...shown, lacks: [{ what: "text", comes: true }] },
    [
      "Some text in this PDF is missing. It needs a font file that this device gets when connected to pico.",
    ],
  ],
  [
    {
      ...shown,
      lacks: [
        { what: "pictures", comes: true },
        { what: "text", comes: false },
      ],
    },
    [
      "Some pictures in this PDF are missing. It needs a decoder that this device gets when connected to pico.",
      "Some text in this PDF is missing.",
    ],
  ],
];

it.each(cases)("says of %j what the reader must know", (standing, lines) => {
  expect(linesOf(standing)).toStrictEqual(lines);
});
