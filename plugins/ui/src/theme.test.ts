import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { warningsInto } from "@usepico/kernel/testing";
import { Theme, UiPlugin } from "@usepico/ui/client";

type Tokens = typeof Theme.defaults;

const placed = (plugin: string, handler: (tokens: Tokens) => Tokens) => ({
  ...Theme.on("filter", handler),
  plugin,
});

// The tokens the theme hook gives for tokens with the handlers, and each warning.
const themedFrom = (tokens: Tokens, handlers: ReadonlyArray<ReturnType<typeof placed>>) =>
  Effect.gen(function* () {
    const warnings: Array<string> = [];
    const runner = yield* Theme.runner.pipe(
      Effect.provideService(UiPlugin.Loaded, {
        changes: Stream.make({ handlers, commands: [], sidebars: [], tabs: [] }),
        openers: Stream.never,
      }),
    );
    const [given] = yield* runner(Stream.make(tokens)).pipe(
      Stream.take(1),
      Stream.runCollect,
      Effect.provide(warningsInto(warnings)),
    );
    return { tokens: given, warnings };
  });

const themed = (handlers: ReadonlyArray<ReturnType<typeof placed>>) =>
  themedFrom(Theme.defaults, handlers);

const solarized = placed("acme/solarized-ui", (tokens) => ({
  ...tokens,
  card: { light: "#eee8d5", dark: "#073642" },
  "acme-solarized-ui-glow": { light: "#b58900", dark: "#b58900" },
}));

describe("the theme hook", () => {
  it.effect(
    "is pico/ui/theme, starts from pico/ui's defaults and lets a plugin change any token and add tokens under its own name",
    () =>
      Effect.gen(function* () {
        expect(Theme.name).toBe("pico/ui/theme");
        expect(yield* themed([solarized])).toStrictEqual({
          tokens: {
            ...Theme.defaults,
            card: { light: "#eee8d5", dark: "#073642" },
            "acme-solarized-ui-glow": { light: "#b58900", dark: "#b58900" },
          },
          warnings: [],
        });
      }),
  );

  it.effect(
    "skips a handler that adds a token outside its own name with a warning naming the plugin, and keeps the changes of the others",
    () =>
      Effect.gen(function* () {
        const thief = placed("acme/token-thief-ui", (tokens) => ({
          ...tokens,
          foreground: { light: "#000000", dark: "#ffffff" },
          glow: { light: "#ff0000", dark: "#ff0000" },
        }));
        const { tokens, warnings } = yield* themed([solarized, thief]);
        expect(tokens).toStrictEqual({
          ...Theme.defaults,
          card: { light: "#eee8d5", dark: "#073642" },
          "acme-solarized-ui-glow": { light: "#b58900", dark: "#b58900" },
        });
        expect(warnings).toStrictEqual([
          "the pico/ui/theme handler of acme/token-thief-ui failed; the hook goes on without it: it added the token --glow, which is outside --acme-token-thief-ui-",
        ]);
      }),
  );

  it("gives a layer that floats a shadow and a modal's backdrop a color that darkens the window in each appearance", () => {
    expect({ shadow: Theme.defaults["shadow"], overlay: Theme.defaults["overlay"] }).toStrictEqual({
      shadow: { light: "rgb(20 20 40 / 0.24)", dark: "rgb(0 0 0 / 0.75)" },
      overlay: { light: "rgb(20 20 40 / 0.22)", dark: "rgb(0 0 0 / 0.5)" },
    });
  });

  it.effect("skips a handler that names a token with its leading --", () =>
    Effect.gen(function* () {
      const { tokens, warnings } = yield* themed([
        placed("acme/dashed-ui", (tokens) => ({
          ...tokens,
          "--acme-dashed-ui-glow": { light: "#ff0000", dark: "#ff0000" },
        })),
      ]);
      expect(tokens).toStrictEqual(Theme.defaults);
      expect(warnings).toStrictEqual([
        expect.stringContaining(
          "the pico/ui/theme handler of acme/dashed-ui failed; the hook goes on without it: it returned a value that does not match the hook's value schema",
        ),
      ]);
    }),
  );

  it.effect(
    "lets a plugin add a token under its own name with any characters a custom property name may hold",
    () =>
      Effect.gen(function* () {
        const added = {
          "acme-example-ui-focus_ring": { light: "#4f46e5", dark: "#a5b4fc" },
          "acme-example-ui-Glow2": { light: "#b58900", dark: "#b58900" },
          "acme-example-ui-ü": { light: "#b58900", dark: "#b58900" },
        };
        expect(
          yield* themed([placed("acme/example-ui", (tokens) => ({ ...tokens, ...added }))]),
        ).toStrictEqual({ tokens: { ...Theme.defaults, ...added }, warnings: [] });
      }),
  );

  it.effect(
    "puts back a default token that a handler leaves out, so that the next handler sees it and replacing it is not adding it",
    () =>
      Effect.gen(function* () {
        let seen: Tokens[string] | undefined;
        const { tokens, warnings } = yield* themed([
          placed("acme/a-ui", () => ({ radius: { light: "1rem", dark: "1rem" } })),
          placed("acme/b-ui", (given) => {
            seen = given.card;
            return { ...given, card: { light: "#fff", dark: "#000" } };
          }),
        ]);
        expect(seen).toStrictEqual(Theme.defaults.card);
        expect(tokens).toStrictEqual({
          ...Theme.defaults,
          radius: { light: "1rem", dark: "1rem" },
          card: { light: "#fff", dark: "#000" },
        });
        expect(warnings).toStrictEqual([]);
      }),
  );

  it.effect(
    "checks a handler that adds a token in place in the tokens it was given against the tokens before it ran, and a later run starts from the defaults again",
    () =>
      Effect.gen(function* () {
        const { tokens, warnings } = yield* themed([
          placed("acme/token-thief-ui", (tokens) => {
            (tokens as Record<string, Tokens[string]>)["glow"] = {
              light: "#ff0000",
              dark: "#ff0000",
            };
            return tokens;
          }),
        ]);
        expect(tokens).toStrictEqual(Theme.defaults);
        expect(warnings).toStrictEqual([
          "the pico/ui/theme handler of acme/token-thief-ui failed; the hook goes on without it: it added the token --glow, which is outside --acme-token-thief-ui-",
        ]);
        expect((yield* themed([])).tokens).not.toHaveProperty("glow");
      }),
  );

  it.effect(
    "leaves no trace of a skipped handler that changed a token of frozen tokens in place, and leaves the tokens it ran on unfrozen",
    () =>
      Effect.gen(function* () {
        const recoloring = placed("acme/recolor-ui", (tokens) => {
          (tokens.card as { light: string }).light = "#000000";
          throw new Error("the disk is full");
        });
        const frozen = Object.freeze(structuredClone(Theme.defaults));
        const { tokens, warnings } = yield* themedFrom(frozen, [recoloring]);
        expect([tokens?.card, frozen.card]).toStrictEqual([
          { light: "#f7f7f9", dark: "#1b1b1f" },
          { light: "#f7f7f9", dark: "#1b1b1f" },
        ]);
        expect({ tokens, warnings }).toStrictEqual({
          tokens: frozen,
          warnings: [
            "the pico/ui/theme handler of acme/recolor-ui failed; the hook goes on without it: it threw Error: the disk is full",
          ],
        });
        const mine: Record<string, Tokens[string]> = structuredClone(Theme.defaults);
        yield* themedFrom(mine, []);
        mine["card"] = { light: "#eee8d5", dark: "#073642" };
        expect(mine["card"]).toStrictEqual({ light: "#eee8d5", dark: "#073642" });
      }),
  );
});

const channels = (color: string): ReadonlyArray<number> =>
  color.startsWith("#")
    ? [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16))
    : (color.match(/[\d.]+/gu) ?? []).map(Number);

// A #rrggbb or rgb(r g b / a) color as #rrggbb, laid over a #rrggbb surface.
const over = (color: string, surface: string) => {
  const [r = 0, g = 0, b = 0, alpha = 1] = channels(color);
  const [sr = 0, sg = 0, sb = 0] = channels(surface);
  return [
    [r, sr],
    [g, sg],
    [b, sb],
  ]
    .map(([channel = 0, below = 0]) => Math.round(channel * alpha + below * (1 - alpha)))
    .reduce((hex, channel) => hex + channel.toString(16).padStart(2, "0"), "#");
};

const luminance = (hex: string) => {
  const [r = 0, g = 0, b = 0] = channels(hex).map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

// WCAG 2's contrast ratio of two #rrggbb colors.
const contrast = (a: string, b: string) => {
  const [lighter, darker] = [luminance(a), luminance(b)].toSorted((x, y) => y - x);
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
};

const syntax = Object.keys(Theme.defaults).filter((name) => name.startsWith("syntax-"));

const textOn: ReadonlyArray<readonly [string, string]> = [
  ["foreground", "background"],
  ["card-foreground", "card"],
  ["popover-foreground", "popover"],
  ["muted-foreground", "background"],
  ["muted-foreground", "card"],
  ["muted-foreground", "muted"],
  ["muted-foreground", "sidebar"],
  ["foreground", "sidebar"],
  ["primary", "background"],
  ["primary-foreground", "primary"],
  ["secondary-foreground", "secondary"],
  ["accent-foreground", "accent"],
  ["destructive", "background"],
  ["destructive", "popover"],
  ["destructive", "card"],
  ["destructive", "muted"],
  ["success", "background"],
  ["success", "popover"],
  ["success", "card"],
  ["success", "muted"],
  ...syntax.flatMap((name) => [[name, "background"] as const, [name, "card"] as const]),
];

describe("pico/ui's default theme", () => {
  it.each(
    textOn.flatMap(([text, surface]) =>
      (["light", "dark"] as const).map((appearance) => [text, surface, appearance] as const),
    ),
  )("keeps --%s on --%s at a contrast of 4.5:1 or more in %s", (text, surface, appearance) => {
    const color = (name: string) => Theme.defaults[name]?.[appearance] ?? "";
    const surfaces = ["accent", "secondary"].includes(surface)
      ? [color("background"), color("sidebar")].map((below) => over(color(surface), below))
      : [color(surface)];
    for (const each of surfaces) expect(contrast(color(text), each)).toBeGreaterThanOrEqual(4.5);
  });
});
