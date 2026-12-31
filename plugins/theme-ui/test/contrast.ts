import { ThemeName } from "@usepico/theme-ui/api";
import { themes } from "@usepico/theme-ui/themes";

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

export interface Row {
  readonly theme: ThemeName;
  readonly appearance: "light" | "dark";
  readonly pair: string;
  readonly ratio: number;
}

// The text pairs a theme keeps readable, so a plugin can draw any of them: foreground, muted-foreground,
// destructive and success on every surface, each *-foreground on its own color, and each syntax color on
// muted. secondary and accent are translucent, so they are taken over background and over sidebar.
export const rows = (): ReadonlyArray<Row> =>
  ThemeName.literals.flatMap((theme) =>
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
      for (const text of ["destructive", "success"])
        for (const surface of surfaces)
          pairs.push([`${text} on ${surface}`, parse(color(text)), parse(color(surface))]);
      return pairs.map(([pair, text, surface]) => ({
        theme,
        appearance,
        pair,
        ratio: ratio(text, surface),
      }));
    }),
  );

const toOklab = ([r, g, b]: Rgba): readonly [number, number, number] => {
  const [lr = 0, lg = 0, lb = 0] = [r, g, b].map((channel) => {
    const unit = channel / 255;
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  });
  const [l, m, s] = [
    Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb),
    Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb),
    Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb),
  ];
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};

const fromOklab = ([lightness, a, b]: readonly [number, number, number]): Rgba => {
  const [l, m, s] = [
    (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3,
  ];
  const encode = (linear: number) => {
    const unit = linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, unit)) * 255);
  };
  return [
    encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    encode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    1,
  ];
};

// color-mix(in oklab, top share%, under), both opaque.
const mixed = (top: string, share: number, under: string): Rgba => {
  const [a, b] = [toOklab(parse(top)), toOklab(parse(under))];
  return fromOklab(
    [0, 1, 2].map((at) => (a[at] ?? 0) * share + (b[at] ?? 0) * (1 - share)) as never,
  );
};

// color-mix(in oklab, color share%, transparent) laid over what is below it.
const tinted = (color: string, share: number, under: Rgba): Rgba => {
  const [r, g, b] = parse(color);
  return [r, g, b]
    .map((channel, at) => channel * share + (under[at] ?? 0) * (1 - share))
    .concat(1) as unknown as Rgba;
};

// A mention chip's text against the chip over the surface it is drawn on: in a sent message the user bubble
// (primary 11% over background), in an unsent one the red-tinted card (destructive 9% over background). A chip
// with a claim is --primary on an opaque --background, at rest and hovered, so it reads as well as the reply
// link, --primary on --background, which is the bar a theme itself sets. One without is --foreground on
// foreground 9% over the surface.
export const chipRows = (): ReadonlyArray<Row> =>
  ThemeName.literals.flatMap((theme) =>
    (["light", "dark"] as const).flatMap((appearance) => {
      const tokens = themes[theme];
      const color = (name: string) => tokens[name]?.[appearance] ?? "";
      const pairs: Array<readonly [string, Rgba, Rgba]> = [
        ["reply link: primary on background", parse(color("primary")), parse(color("background"))],
      ];
      const surfaces: Array<readonly [string, Rgba]> = [
        ["bubble", mixed(color("primary"), 0.11, color("background"))],
        ["unsent message", mixed(color("destructive"), 0.09, color("background"))],
      ];
      for (const [name, surface] of surfaces) {
        pairs.push(
          [`chip in ${name}: primary on chip`, parse(color("primary")), parse(color("background"))],
          [
            `chip in ${name}: foreground on chip`,
            parse(color("foreground")),
            tinted(color("foreground"), 0.09, surface),
          ],
        );
      }
      return pairs.map(([pair, text, surface]) => ({
        theme,
        appearance,
        pair,
        ratio: ratio(text, surface),
      }));
    }),
  );

if (import.meta.main) {
  const all = [...rows(), ...chipRows()];
  const lines = all.map(
    (row) =>
      `${row.theme.padEnd(20)} ${row.appearance.padEnd(5)} ${row.ratio
        .toFixed(2)
        .padStart(6)}  ${row.pair}`,
  );
  const failing = all.filter(({ ratio: found }) => found < 4.5);
  lines.push(`${all.length} pairs, ${failing.length} under 4.5:1`);
  process.stdout.write(`${lines.join("\n")}\n`);
  if (failing.length > 0) process.exit(1);
}
