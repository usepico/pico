import { ThemeName } from "@usepico/theme-ui/api";
import { themes } from "@usepico/theme-ui/themes";

type Rgb = readonly [number, number, number];

const plugins = `${import.meta.dirname}/../../..`;
const diffCss = await Bun.file(`${plugins}/diff-ui/src/ui/diff.module.css`).text();
const syntaxCss = await Bun.file(`${plugins}/../packages/highlight/src/syntax.module.css`).text();
const filesCss = await Bun.file(`${plugins}/files-ui/src/ui/files.module.css`).text();
const markdownCss = await Bun.file(`${plugins}/markdown-ui/src/ui/markdown.module.css`).text();

const parse = (hex: string): Rgb => {
  const found = /^#([0-9a-f]{6})$/iu.exec(hex)?.[1];
  if (found === undefined) throw new Error(`cannot read the color ${hex}`);
  return [0, 2, 4].map((at) => Number.parseInt(found.slice(at, at + 2), 16)) as unknown as Rgb;
};

const linear = (channel: number) => {
  const unit = channel / 255;
  return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
};

const ratio = (a: Rgb, b: Rgb) => {
  const light = ([r, g, blue]: Rgb) =>
    0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(blue);
  const [high = 0, low = 0] = [light(a), light(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};

const toOklab = ([r, g, b]: Rgb): ReadonlyArray<number> => {
  const [lr, lg, lb] = [linear(r), linear(g), linear(b)] as const;
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};

const fromOklab = ([lightness = 0, a = 0, b = 0]: ReadonlyArray<number>): Rgb => {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const [r = 0, g = 0, blue = 0] = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((unit) => {
    const clamped = Math.min(1, Math.max(0, unit));
    const encoded = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055;
    return Math.round(encoded * 255);
  });
  return [r, g, blue];
};

// color-mix(in oklab, first share%, second) of two opaque colors.
const mixOklab = (first: Rgb, share: number, second: Rgb): Rgb => {
  const [a, b] = [toOklab(first), toOklab(second)];
  return fromOklab(a.map((channel, at) => (channel * share + (b[at] ?? 0) * (100 - share)) / 100));
};

// color-mix(in oklab, color share%, transparent) is the color at alpha share%, which the row then
// blends with what is under it in sRGB.
const over = (top: Rgb, alpha: number, under: Rgb): Rgb =>
  top.map((channel, at) => channel * alpha + (under[at] ?? 0) * (1 - alpha)) as unknown as Rgb;

const only = (css: string, pattern: RegExp, what: string) => {
  const found = [...css.matchAll(pattern)];
  if (found.length !== 1) throw new Error(`expected one ${what} in the CSS, found ${found.length}`);
  return found[0] ?? [];
};

const style = () => {
  const text2 = Number(
    only(
      diffCss,
      /--text: color-mix\(in oklab, var\(--foreground\) (\d+)%, var\(--muted-foreground\)\);/gu,
      "--text",
    )[1],
  );
  only(
    diffCss,
    /\.region \{[^}]*\n  background: var\(--muted\);\n  color: var\(--text\);/gu,
    ".region on --muted with --text",
  );
  only(
    diffCss,
    /\.row\[data-sign="\+"\]::before,\n\.row\[data-sign="-"\]::before \{\n  color: inherit;\n\}/gu,
    "number color of the changed rows",
  );
  return (["+", "-"] as const).map((sign) => {
    const row = `\\.row\\[data-sign="${sign === "+" ? "\\+" : sign}"\\]`;
    const [, share, tintToken, tint] = only(
      diffCss,
      new RegExp(
        `${row} \\{\\n  --share: (\\d+)%;\\n  background: color-mix\\(in oklab, var\\(--([a-z-]+)\\) (\\d+)%, transparent\\);\\n\\}`,
        "gu",
      ),
      `row tint of ${sign}`,
    );
    const [, signToken, signShare] = only(
      diffCss,
      new RegExp(
        `${row} \\.sign \\{\\n  color: color-mix\\(in oklab, var\\(--([a-z-]+)\\) (\\d+)%, var\\(--foreground\\)\\);\\n\\}`,
        "gu",
      ),
      `sign color of ${sign}`,
    );
    return {
      sign,
      tintToken: tintToken ?? "",
      signToken: signToken ?? "",
      tint: Number(tint),
      share: Number(share),
      signShare: Number(signShare),
      text2,
    };
  });
};

export interface Row {
  readonly theme: ThemeName;
  readonly appearance: "light" | "dark";
  readonly pair: string;
  readonly ratio: number;
}

// The sign, line number and text of each changed row of an edit's diff on that row, as the CSS of
// pico/diff-ui draws them: the row is its token at a share of alpha over muted.
export const rows = (): ReadonlyArray<Row> => {
  const styles = style();
  return ThemeName.literals.flatMap((theme) =>
    (["light", "dark"] as const).flatMap((appearance) => {
      const color = (name: string) => parse(themes[theme][name]?.[appearance] ?? "");
      const text = mixOklab(color("foreground"), styles[0]?.text2 ?? 0, color("muted-foreground"));
      return styles.flatMap(({ sign, tintToken, signToken, tint, signShare }) => {
        const row = over(color(tintToken), tint / 100, color("muted"));
        const signColor = mixOklab(color(signToken), signShare, color("foreground"));
        return (
          [
            ["sign", signColor],
            ["line number", text],
            ["text", text],
          ] as const
        ).map(([part, found]) => ({
          theme,
          appearance,
          pair: `${part} of a ${sign} row`,
          ratio: ratio(found, row),
        }));
      });
    }),
  );
};

export interface Distance {
  readonly theme: ThemeName;
  readonly appearance: "light" | "dark";
  readonly distance: number;
}

// How far apart the colors of the + sign and the - sign of an edit's diff are in the a/b plane of
// OKLab, the hue and chroma, in each theme and appearance. The signs stand for the rows.
export const signDistances = (): ReadonlyArray<Distance> => {
  const styles = style();
  return ThemeName.literals.flatMap((theme) =>
    (["light", "dark"] as const).map((appearance) => {
      const color = (name: string) => parse(themes[theme][name]?.[appearance] ?? "");
      const [added = [], removed = []] = styles.map(({ signToken, signShare }) =>
        toOklab(mixOklab(color(signToken), signShare, color("foreground"))),
      );
      return {
        theme,
        appearance,
        distance: Math.hypot(
          (added[1] ?? 0) - (removed[1] ?? 0),
          (added[2] ?? 0) - (removed[2] ?? 0),
        ),
      };
    }),
  );
};

export interface Hue {
  readonly theme: ThemeName;
  readonly appearance: "light" | "dark";
  readonly part: "tint" | "sign";
  readonly token: string;
  readonly hue: number;
}

// The OKLab hue in degrees (green is about 142, yellow 110, teal 180, blue 264) of the token that an
// added row's tint and its + are drawn from, in each theme and appearance.
export const addedHues = (): ReadonlyArray<Hue> => {
  const added = style().find(({ sign }) => sign === "+");
  return ThemeName.literals.flatMap((theme) =>
    (["light", "dark"] as const).flatMap((appearance) =>
      (
        [
          ["tint", added?.tintToken ?? ""],
          ["sign", added?.signToken ?? ""],
        ] as const
      ).map(([part, token]) => {
        const [, a = 0, b = 0] = toOklab(parse(themes[theme][token]?.[appearance] ?? ""));
        return { theme, appearance, part, token, hue: (Math.atan2(b, a) * 180) / Math.PI };
      }),
    ),
  );
};

// The syntaxes of @usepico/highlight, from its stylesheet, so that one added there is checked here.
const syntaxes = [...syntaxCss.matchAll(/^\.([a-z]+) \{/gmu)].map(([, name]) => name ?? "");

export interface SyntaxRow {
  readonly theme: ThemeName;
  readonly appearance: "light" | "dark";
  readonly syntax: string;
  readonly sign: "+" | "-";
  // The syntax color of a changed row, mixed toward --foreground, on the row.
  readonly ratio: number;
  // The theme's own color of the syntax on the row with no mix, and on --muted with no tint.
  readonly untouched: number;
  readonly onMuted: number;
}

const changedToken = (syntax: string) =>
  only(
    diffCss,
    new RegExp(
      `\\.${syntax} \\{\\n  color: color-mix\\(in oklab, var\\(--([a-z-]+)\\) var\\(--share\\), var\\(--foreground\\)\\);\\n\\}`,
      "gu",
    ),
    `color of ${syntax} on a changed row`,
  )[1] ?? "";

// Each syntax color of a changed row of a diff, on the row's tint over --muted, as pico/diff-ui draws
// it: the theme's color mixed toward --foreground, in the share that the row's sign sets. A context row has no tint and no mix, and its
// colors are the theme's.
export const syntaxRows = (): ReadonlyArray<SyntaxRow> => {
  const styles = style();
  return ThemeName.literals.flatMap((theme) =>
    (["light", "dark"] as const).flatMap((appearance) => {
      const color = (name: string) => parse(themes[theme][name]?.[appearance] ?? "");
      return styles.flatMap(({ sign, tintToken, tint, share }) => {
        const row = over(color(tintToken), tint / 100, color("muted"));
        return syntaxes.map((syntax) => {
          const token = changedToken(syntax);
          return {
            theme,
            appearance,
            syntax,
            sign,
            ratio: ratio(mixOklab(color(token), share, color("foreground")), row),
            untouched: ratio(color(token), row),
            onMuted: ratio(color(token), color("muted")),
          };
        });
      });
    }),
  );
};

export interface DiffSyntaxRow {
  readonly theme: ThemeName;
  readonly appearance: "light" | "dark";
  readonly syntax: "inserted" | "deleted";
  readonly where: "text view" | "fence";
  readonly ratio: number;
}

const block = (css: string, selector: string, background: string) => {
  const found = only(
    css,
    new RegExp(`${selector} \\{[^}]*\\n  background: var\\(--(${background})\\);`, "gu"),
    `${selector} on --${background}`,
  );
  return found[1] ?? "";
};

// The two syntaxes of a diff's source, as the text view of pico/files-ui and a fence of
// pico/markdown-ui draw them, each on the background of the place.
// The token and share that the source's added and removed text are mixed from, and those of the + and
// - signs of a drawn diff, which the text is to match.
export const sourceMixes = () => {
  const signs = style();
  return (["inserted", "deleted"] as const).map((syntax, at) => {
    const [, token, share] = only(
      syntaxCss,
      new RegExp(
        `\\.${syntax} \\{\\n  color: color-mix\\(in oklab, var\\(--([a-z-]+)\\) (\\d+)%, var\\(--foreground\\)\\);\\n\\}`,
        "gu",
      ),
      `color of ${syntax}`,
    );
    return {
      syntax,
      text: [token, Number(share)],
      sign: [signs[at]?.signToken, signs[at]?.signShare],
    };
  });
};

export const diffSyntaxRows = (): ReadonlyArray<DiffSyntaxRow> => {
  const places = [
    ["text view", block(filesCss, "\\.page", "background")],
    ["fence", block(markdownCss, "\\.code", "muted")],
  ] as const;
  const mixes = (["inserted", "deleted"] as const).map((syntax) => {
    const [, token, share] = only(
      syntaxCss,
      new RegExp(
        `\\.${syntax} \\{\\n  color: color-mix\\(in oklab, var\\(--([a-z-]+)\\) (\\d+)%, var\\(--foreground\\)\\);\\n\\}`,
        "gu",
      ),
      `color of ${syntax}`,
    );
    return { syntax, token: token ?? "", share: Number(share) };
  });
  return ThemeName.literals.flatMap((theme) =>
    (["light", "dark"] as const).flatMap((appearance) => {
      const color = (name: string) => parse(themes[theme][name]?.[appearance] ?? "");
      return places.flatMap(([where, background]) =>
        mixes.map(({ syntax, token, share }) => ({
          theme,
          appearance,
          syntax,
          where,
          ratio: ratio(mixOklab(color(token), share, color("foreground")), color(background)),
        })),
      );
    }),
  );
};

if (import.meta.main) {
  const all = rows();
  const lines = all.map(
    (row) =>
      `${row.theme.padEnd(20)} ${row.appearance.padEnd(5)} ${row.ratio
        .toFixed(2)
        .padStart(6)}  ${row.pair}`,
  );
  const failing = all.filter(({ ratio: found }) => found < 4.5);
  for (const { theme, appearance, distance } of signDistances())
    lines.push(
      `${theme.padEnd(20)} ${appearance.padEnd(5)} ${distance.toFixed(3)}  distance of the signs`,
    );
  for (const { theme, appearance, part, token, hue } of addedHues())
    lines.push(
      `${theme.padEnd(20)} ${appearance.padEnd(5)} ${hue.toFixed(0).padStart(5)}  hue of the ${part} of a + row, --${token}`,
    );
  const syntaxAll = syntaxRows();
  for (const row of syntaxAll)
    lines.push(
      `${row.theme.padEnd(20)} ${row.appearance.padEnd(5)} ${row.ratio.toFixed(2).padStart(6)}  ${row.syntax} on a ${row.sign} row (theme's color ${row.untouched.toFixed(2)}, on --muted ${row.onMuted.toFixed(2)})`,
    );
  const diffSyntax = diffSyntaxRows();
  for (const row of diffSyntax)
    lines.push(
      `${row.theme.padEnd(20)} ${row.appearance.padEnd(5)} ${row.ratio.toFixed(2).padStart(6)}  ${row.syntax} in the ${row.where}`,
    );
  const failingSyntax = syntaxAll.filter(({ ratio: found }) => found < 4.5);
  const failingDiffSyntax = diffSyntax.filter(({ ratio: found }) => found < 4.5);
  const tintOnly = syntaxAll.filter(({ untouched, onMuted }) => untouched < 4.5 && onMuted >= 4.5);
  const themeOwn = syntaxAll.filter(({ onMuted }) => onMuted < 4.5);
  lines.push(
    `${syntaxAll.length} syntax pairs on changed rows: ${failingSyntax.length} under 4.5:1 after the mix; ${tintOnly.length} were under only because of the tint; ${themeOwn.length} are under on --muted whatever the tint`,
  );
  lines.push(`${diffSyntax.length} diff syntax pairs: ${failingDiffSyntax.length} under 4.5:1`);
  lines.push(`${all.length} pairs, ${failing.length} under 4.5:1`);
  process.stdout.write(`${lines.join("\n")}\n`);
  if (failing.length > 0) process.exit(1);
}
