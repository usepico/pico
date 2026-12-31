import { ThemeName } from "@usepico/theme-ui/api";
import { themes } from "@usepico/theme-ui/themes";
import "../../conversation-ui/src/ui/conversation.module.css";
import "../../edit-ui/src/ui/edit.module.css";

type Rgba = readonly [number, number, number, number];

export const parse = (color: string): Rgba => {
  const hex = /^#([0-9a-f]{6})$/iu.exec(color)?.[1];
  if (hex !== undefined)
    return [0, 2, 4]
      .map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
      .concat(1) as unknown as Rgba;
  const rgb = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/u.exec(color);
  if (rgb === null) throw new Error(`cannot read the color ${color}`);
  return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Number(rgb[4])];
};

const over = (color: string, under: string): Rgba => {
  const [r, g, b, alpha] = parse(color);
  const below = parse(under);
  return [r, g, b]
    .map((channel, at) => channel * alpha + (below[at] ?? 0) * (1 - alpha))
    .concat(1) as unknown as Rgba;
};

export const luminance = ([r, g, b]: Rgba) => {
  const [lr = 0, lg = 0, lb = 0] = [r, g, b].map((channel) => {
    const unit = channel / 255;
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
};

const ratio = (a: Rgba, b: Rgba) => {
  const [high = 0, low = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};

const toOklab = ([r, g, b]: Rgba): ReadonlyArray<number> => {
  const [lr = 0, lg = 0, lb = 0] = [r, g, b].map((channel) => {
    const unit = channel / 255;
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};

const fromOklab = ([lightness = 0, a = 0, b = 0]: ReadonlyArray<number>): Rgba => {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const [r = 0, g = 0, blue = 0] = linear.map((unit) => {
    const clamped = Math.min(1, Math.max(0, unit));
    const encoded = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055;
    return Math.round(encoded * 255);
  });
  return [r, g, blue, 1];
};

// color-mix(in oklab, first percent%, second) for two opaque colors.
const mixOklab = (first: Rgba, percent: number, second: Rgba): Rgba => {
  const [a, b] = [toOklab(first), toOklab(second)];
  return fromOklab(
    a.map((channel, at) => (channel * percent) / 100 + (b[at] ?? 0) * (1 - percent / 100)),
  );
};

const blend = (top: Rgba, alpha: number, under: Rgba): Rgba =>
  [0, 1, 2]
    .map((at) => (top[at] ?? 0) * alpha + (under[at] ?? 0) * (1 - alpha))
    .concat(1) as unknown as Rgba;

const only = (css: string, pattern: RegExp, what: string) => {
  const found = [...css.matchAll(pattern)];
  if (found.length !== 1) throw new Error(`expected one ${what} in the CSS, found ${found.length}`);
  return found[0] ?? [];
};

// The side-effect imports above make vitest --changed run the tests that import this file when either
// CSS file changes. Bun and vitest give a .module.css import as its class names, so the text is read apart.
const conversationCss = await Bun.file(
  `${import.meta.dirname}/../../conversation-ui/src/ui/conversation.module.css`,
).text();
const editCss = await Bun.file(
  `${import.meta.dirname}/../../edit-ui/src/ui/edit.module.css`,
).text();
const diffStyle = () => {
  const text2 = Number(
    only(
      conversationCss,
      /--text2: color-mix\(in oklab, var\(--foreground\) (\d+)%, var\(--muted-foreground\)\);/gu,
      "--text2",
    )[1],
  );
  only(
    editCss,
    /\.diff \{[^}]*\n  background: var\(--muted\);[^}]*\n  color: var\(--text2\);/gu,
    ".diff on --muted with --text2",
  );
  only(
    editCss,
    /\.row\[data-sign="\+"\] \.number,\n\.row\[data-sign="-"\] \.number \{\n  color: inherit;\n\}/gu,
    "number color of the changed rows",
  );
  return (["+", "-"] as const).map((sign) => {
    const row = `\\.row\\[data-sign="${sign === "+" ? "\\+" : sign}"\\]`;
    const [, token, tint] = only(
      editCss,
      new RegExp(
        `${row} \\{\\n  background: color-mix\\(in oklab, var\\(--([a-z-]+)\\) (\\d+)%, transparent\\);\\n\\}`,
        "gu",
      ),
      `row tint of ${sign}`,
    );
    const [, signToken, signShare] = only(
      editCss,
      new RegExp(
        `${row} \\.sign \\{\\n  color: color-mix\\(in oklab, var\\(--([a-z-]+)\\) (\\d+)%, var\\(--foreground\\)\\);\\n\\}`,
        "gu",
      ),
      `sign color of ${sign}`,
    );
    if (token !== signToken)
      throw new Error(`the tint and the sign of ${sign} use different tokens`);
    return { sign, token: token ?? "", tint: Number(tint), signShare: Number(signShare), text2 };
  });
};

export interface Row {
  readonly theme: ThemeName;
  readonly appearance: "light" | "dark";
  readonly pair: string;
  readonly ratio: number;
}

// Text on the surfaces the window draws it on: foreground and muted-foreground on every surface, each
// *-foreground on its own color, each syntax color on muted, where code is drawn, destructive on every
// surface, and the sign, number and text of a changed row of an edit's diff on that row. secondary and accent
// are translucent, so they are taken over background and over sidebar.
export const rows = (): ReadonlyArray<Row> => {
  const style = diffStyle();
  return ThemeName.literals.flatMap((theme) =>
    (["light", "dark"] as const).flatMap((appearance) => {
      const tokens = themes[theme];
      const color = (name: string) => tokens[name]?.[appearance] ?? "";
      const surfaces = ["background", "card", "popover", "muted", "sidebar"];
      const pairs: Array<readonly [string, Rgba, Rgba]> = [];
      for (const text of ["foreground", "muted-foreground"])
        for (const surface of surfaces)
          pairs.push([`${text} on ${surface}`, parse(color(text)), parse(color(surface))]);
      for (const own of ["card", "popover", "primary"])
        pairs.push([
          `${own}-foreground on ${own}`,
          parse(color(`${own}-foreground`)),
          parse(color(own)),
        ]);
      for (const own of ["secondary", "accent"])
        for (const under of ["background", "sidebar"])
          pairs.push([
            `${own}-foreground on ${own} over ${under}`,
            parse(color(`${own}-foreground`)),
            over(color(own), color(under)),
          ]);
      for (const name of Object.keys(tokens).filter((token) => token.startsWith("syntax-")))
        pairs.push([`${name} on muted`, parse(color(name)), parse(color("muted"))]);
      for (const surface of surfaces)
        pairs.push([
          `destructive on ${surface}`,
          parse(color("destructive")),
          parse(color(surface)),
        ]);
      const text = mixOklab(
        parse(color("foreground")),
        style[0]?.text2 ?? 0,
        parse(color("muted-foreground")),
      );
      for (const { sign, token, tint, signShare } of style) {
        const row = blend(parse(color(token)), tint / 100, parse(color("muted")));
        const signColor = mixOklab(parse(color(token)), signShare, parse(color("foreground")));
        for (const [part, found] of [
          ["sign", signColor],
          ["number", text],
          ["text", text],
        ] as const)
          pairs.push([`${part} of a ${sign} row of the diff on the row`, found, row]);
      }
      return pairs.map(([pair, text, surface]) => ({
        theme,
        appearance,
        pair,
        ratio: ratio(text, surface),
      }));
    }),
  );
};

if (import.meta.main) {
  const all = rows();
  const lines = all.map(
    (row) =>
      `${row.theme.padEnd(10)} ${row.appearance.padEnd(5)} ${row.ratio.toFixed(2).padStart(6)}  ${row.pair}`,
  );
  const failing = all.filter(({ ratio: found }) => found < 4.5);
  lines.push(`${all.length} pairs, ${failing.length} under 4.5:1`);
  process.stdout.write(`${lines.join("\n")}\n`);
  if (failing.length > 0) process.exit(1);
}
