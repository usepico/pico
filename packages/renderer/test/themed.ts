// A row whose colors come from a Theme node that overrides card in the dark scheme only.
export const themed = {
  t: "Theme",
  p: { dark: { colors: { card: "#073642" } } },
  c: [
    {
      t: "View",
      p: { style: { backgroundColor: "$card", borderRadius: "$radius" } },
      c: [
        { t: "Text", c: ["plain"] },
        { t: "Text", p: { style: { fontFamily: "$font-mono" } }, c: ["mono"] },
        {
          t: "Theme",
          p: {
            dark: { colors: { foreground: "#839496" } },
            light: { colors: { foreground: "#586e75" } },
          },
          c: [{ t: "Text", c: ["inner"] }],
        },
      ],
    },
  ],
};
