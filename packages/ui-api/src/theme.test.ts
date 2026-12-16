import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { baseColors, Color, defaults, merge, resolveColor, ThemeLayer } from "@usepico/ui-api";

const layerA = { dark: { colors: { "pico/ui.sidebar": "$card" } } } as const;
const layerB = { dark: { colors: { card: "#073642" }, radius: 4 } } as const;
const darkForeground = defaults.dark.colors["foreground"];
const darkCard = defaults.dark.colors["card"];

const required = [
  "background",
  "foreground",
  "card",
  "card-foreground",
  "popover",
  "popover-foreground",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "destructive",
  "destructive-foreground",
  "border",
  "input",
  "ring",
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
  "success",
  "success-foreground",
  "warning",
  "warning-foreground",
  "info",
  "info-foreground",
  "code",
  "code-foreground",
  "diff-addition",
  "diff-deletion",
  "syntax.keyword",
  "syntax.string",
  "syntax.function",
  "syntax.type",
  "syntax.constant",
  "syntax.number",
  "syntax.comment",
  "syntax.operator",
  "syntax.tag",
  "syntax.property",
  "syntax.punctuation",
];

describe("default theme", () => {
  it("names the base colors the contract lists", () => {
    expect(baseColors).toEqual(required);
  });

  it("gives every base color a value in both schemes that decodes as a Color", () => {
    for (const scheme of ["light", "dark"] as const)
      for (const name of required) {
        const value = defaults[scheme].colors[name];
        expect(value, `${scheme} ${name}`).toBeDefined();
        expect(Exit.isSuccess(Schema.decodeUnknownExit(Color)(value)), `${scheme} ${name}`).toBe(
          true,
        );
      }
  });

  it("refers only to base colors", () => {
    const names: ReadonlyArray<string> = baseColors;
    for (const scheme of ["light", "dark"] as const)
      for (const value of Object.values(defaults[scheme].colors))
        if (value.startsWith("$")) expect(names, `${scheme} ${value}`).toContain(value.slice(1));
  });
});

describe("resolveColor", () => {
  it("follows a plugin token to the base token it names", () => {
    expect(resolveColor(merge(defaults, layerA), "dark", "$pico/ui.sidebar")).toBe(darkCard);
  });

  it("lets an inner layer replace a base token and the radius of one scheme", () => {
    const merged = merge(merge(defaults, layerA), layerB);
    expect(resolveColor(merged, "dark", "$pico/ui.sidebar")).toBe("#073642");
    expect(resolveColor(merged, "dark", "$card")).toBe("#073642");
    expect(resolveColor(merged, "light", "$card")).toBe(defaults.light.colors["card"]);
    expect(merged.dark.radius).toBe(4);
    expect(merged.light.radius).toBe(defaults.light.radius);
  });

  it("returns a literal as it is", () => {
    expect(resolveColor(defaults, "dark", "#ff0000")).toBe("#ff0000");
  });

  it("falls back to foreground for a token no layer defines", () => {
    expect(resolveColor(defaults, "dark", "$acme/notes.highlight")).toBe(darkForeground);
    expect(resolveColor(defaults, "light", "$acme/notes.highlight")).toBe(
      defaults.light.colors["foreground"],
    );
  });

  it("falls back to foreground for a token name an object inherits", () => {
    expect(resolveColor(defaults, "dark", "$constructor")).toBe(darkForeground);
    const chained = merge(defaults, { dark: { colors: { a: "$constructor" } } });
    expect(resolveColor(chained, "dark", "$a")).toBe(darkForeground);
  });

  it("falls back to foreground for references that loop", () => {
    const looped = merge(defaults, { dark: { colors: { a: "$b", b: "$a" } } });
    expect(resolveColor(looped, "dark", "$a")).toBe(darkForeground);
    const self = merge(defaults, { dark: { colors: { a: "$a" } } });
    expect(resolveColor(self, "dark", "$a")).toBe(darkForeground);
  });

  it("follows a chain of any length", () => {
    const colors = Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => [`c${i}`, i === 11 ? "#123456" : `$c${i + 1}`]),
    );
    expect(resolveColor(merge(defaults, { dark: { colors } }), "dark", "$c0")).toBe("#123456");
  });

  it("falls back to the layered foreground, then to the default one when that too resolves nowhere", () => {
    const layered = merge(defaults, { dark: { colors: { foreground: "$card" } } });
    expect(resolveColor(layered, "dark", "$missing")).toBe(darkCard);
    const dangling = merge(defaults, {
      light: { colors: { foreground: "$missing" } },
      dark: { colors: { foreground: "$missing" } },
    });
    expect(resolveColor(dangling, "dark", "$other")).toBe(darkForeground);
    expect(resolveColor(dangling, "light", "$other")).toBe(defaults.light.colors["foreground"]);
  });
});

describe("merge", () => {
  it("keeps the outer fonts a layer leaves out", () => {
    const merged = merge(defaults, { light: { fonts: { mono: "JetBrains Mono" } } });
    expect(merged.light.fonts).toEqual({ sans: defaults.light.fonts.sans, mono: "JetBrains Mono" });
    expect(merged.dark.fonts).toEqual(defaults.dark.fonts);
  });

  it("fails a layer whose color names a token badly", () => {
    expect(
      Exit.isFailure(Schema.decodeUnknownExit(ThemeLayer)({ dark: { colors: { Bad: "#fff" } } })),
    ).toBe(true);
  });

  it("takes a Theme layer decoded from a Theme node", () => {
    const layer = Schema.decodeSync(ThemeLayer)({ dark: { colors: { card: "#073642" } } });
    expect(resolveColor(merge(defaults, layer), "dark", "$card")).toBe("#073642");
  });
});
