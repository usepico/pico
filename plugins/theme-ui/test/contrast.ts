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
// destructive and success on every surface, each *-foreground on its own color, each syntax color on
// muted, and primary on background, the color of a link. secondary and accent are translucent, so they are
// taken over background and over sidebar.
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
      pairs.push(["primary on background", parse(color("primary")), parse(color("background"))]);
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

if (import.meta.main) {
  const all = rows();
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
