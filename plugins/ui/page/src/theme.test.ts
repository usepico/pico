// @vitest-environment happy-dom
import { describe, expect, it, vi } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Theme } from "@usepico/ui/client";
import { type Plugin, Plugins } from "@usepico/ui-page/front-end";
import { rememberedTokens, showTheme, writeTokens } from "@usepico/ui-page/theme";

type Tokens = typeof Theme.defaults;

const loaded = (
  plugin: string,
  {
    stylesheet = "",
    theme,
  }: { readonly stylesheet?: string; readonly theme?: (tokens: Tokens) => Tokens },
): Plugin => ({
  _tag: "Loaded",
  plugin: plugin,
  id: "a".repeat(64),
  context: Context.empty(),
  replaces: Context.empty(),
  tabs: [],
  openers: Stream.empty,
  sidebars: [],
  titles: [],
  marks: [],
  hooks: theme === undefined ? [] : [Theme.on("filter", theme)],
  stylesheet,
  commands: [],
  presets: [],
  bar: [],
  hold: Effect.succeed(true),
});

const broken = (plugin: string): Plugin => ({
  _tag: "Broken",
  plugin: plugin,
  problem: "it failed",
  loading: false,
});

const property = (name: string) => document.documentElement.style.getPropertyValue(name);

const pluginStyles = () =>
  [...document.head.querySelectorAll<HTMLStyleElement>("style[data-plugin]")].map((style) => [
    style.dataset["plugin"],
    style.textContent,
  ]);

const solarized = loaded("acme/solarized-ui", {
  stylesheet: ".acme_solarized-ui__0_row{color:var(--primary)}",
  theme: (tokens) => ({
    ...tokens,
    card: { light: "#eee8d5", dark: "#073642" },
    "acme-solarized-ui-glow": { light: "#b58900", dark: "#b58900" },
  }),
});

describe("the window's theme", () => {
  it("writes each token on the root as a custom property, as light-dark() of its values when they differ, and removes a token it wrote before that is gone", () => {
    const root = document.createElement("html");
    const written = writeTokens(root, {
      card: { light: "#f4f4f5", dark: "#18181b" },
      radius: { light: "0.5rem", dark: "0.5rem" },
      "acme-x-glow": { light: "#b58900", dark: "#b58900" },
    });
    expect(root.style.getPropertyValue("--card")).toBe("light-dark(#f4f4f5, #18181b)");
    expect(root.style.getPropertyValue("--radius")).toBe("0.5rem");
    expect(root.style.getPropertyValue("--acme-x-glow")).toBe("#b58900");
    writeTokens(root, { card: { light: "#eee8d5", dark: "#073642" } }, written);
    expect(root.style.getPropertyValue("--card")).toBe("light-dark(#eee8d5, #073642)");
    expect(root.style.getPropertyValue("--radius")).toBe("");
    expect(root.style.getPropertyValue("--acme-x-glow")).toBe("");
  });

  it.effect(
    "writes the theme hook's value with the loaded plugins' handlers and puts each loaded plugin's stylesheet in a <style> named for it, again each time the plugins change",
    () =>
      Effect.gen(function* () {
        document.head.replaceChildren();
        const root = document.documentElement;
        const written = writeTokens(root, Theme.defaults);
        const lists = yield* SubscriptionRef.make<ReadonlyArray<Plugin>>([
          solarized,
          loaded("acme/plain-ui", {}),
          broken("acme/broken-ui"),
          loaded("acme/hover-ui", {
            stylesheet: ".acme_hover-ui__0_row:hover{background:var(--muted)}",
          }),
        ]);
        const scope = yield* Scope.make();
        yield* showTheme(root, written, "home/").pipe(
          Effect.provideService(
            Plugins,
            Plugins.of({ plugins: SubscriptionRef.changes(lists), settled: Effect.void }),
          ),
          Scope.provide(scope),
        );
        const settled = (check: () => boolean) =>
          Effect.yieldNow.pipe(Effect.repeat({ until: check, times: 1_000 }));
        yield* settled(() => property("--card").includes("#eee8d5"));
        expect(property("--card")).toBe("light-dark(#eee8d5, #073642)");
        expect(property("--acme-solarized-ui-glow")).toBe("#b58900");
        expect(property("--background")).toBe("light-dark(#ffffff, #131316)");
        expect(pluginStyles()).toStrictEqual([
          ["acme/hover-ui", ".acme_hover-ui__0_row:hover{background:var(--muted)}"],
          ["acme/solarized-ui", ".acme_solarized-ui__0_row{color:var(--primary)}"],
        ]);

        yield* SubscriptionRef.set(lists, [loaded("acme/plain-ui", {})]);
        yield* settled(() => !property("--card").includes("#eee8d5"));
        expect(property("--card")).toBe("light-dark(#f7f7f9, #1b1b1f)");
        expect(property("--acme-solarized-ui-glow")).toBe("");
        expect(pluginStyles()).toStrictEqual([]);
        yield* Scope.close(scope, Exit.void);
      }),
  );

  it("sets the root's color-scheme to the one appearance of a theme whose background is one color, by how light it is, and leaves it to the system otherwise", () => {
    const root = document.createElement("html");
    const background = (light: string, dark: string) => ({
      ...Theme.defaults,
      background: { light, dark },
    });
    writeTokens(root, background("#282a36", "#282a36"));
    expect(root.style.getPropertyValue("color-scheme")).toBe("dark");
    writeTokens(root, background("#fdf6e3", "#fdf6e3"));
    expect(root.style.getPropertyValue("color-scheme")).toBe("light");
    writeTokens(root, background("rgb(40 42 54)", "rgb(40 42 54)"));
    expect(root.style.getPropertyValue("color-scheme")).toBe("dark");
    writeTokens(root, background("#fdf6e3", "#002b36"));
    expect(root.style.getPropertyValue("color-scheme")).toBe("");
    writeTokens(root, Theme.defaults);
    expect(root.style.getPropertyValue("color-scheme")).toBe("");
  });

  describe("the tokens remembered for a home", () => {
    const solarized = { ...Theme.defaults, background: { light: "#fdf6e3", dark: "#002b36" } };
    const keep = (value: string) => localStorage.setItem("pico/ui/theme:a/", value);

    it("are the defaults when the device holds none, or holds broken text, a token short or a value the browser takes for no color", () => {
      localStorage.clear();
      expect(rememberedTokens("a/")).toStrictEqual(Theme.defaults);
      keep("{not json");
      expect(rememberedTokens("a/")).toStrictEqual(Theme.defaults);
      const short = Object.fromEntries(
        Object.entries(solarized).filter(([name]) => name !== "card"),
      );
      keep(JSON.stringify(short));
      expect(rememberedTokens("a/")).toStrictEqual(Theme.defaults);
      vi.stubGlobal("CSS", {
        supports: (_property: string, value: string) => value !== "not a color",
      });
      try {
        keep(JSON.stringify({ ...solarized, card: { light: "not a color", dark: "#000000" } }));
        expect(rememberedTokens("a/")).toStrictEqual(Theme.defaults);
        keep(JSON.stringify(solarized));
        expect(rememberedTokens("a/")).toStrictEqual(solarized);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it.effect(
      "are what showTheme last wrote for that home alone, and only once the handlers are settled",
      () =>
        Effect.gen(function* () {
          localStorage.clear();
          const root = document.createElement("html");
          const settled = yield* Deferred.make<void>();
          const lists = yield* SubscriptionRef.make<ReadonlyArray<Plugin>>([
            loaded("acme/solarized-ui", { theme: () => solarized }),
          ]);
          const scope = yield* Scope.make();
          yield* showTheme(root, writeTokens(root, Theme.defaults), "a/").pipe(
            Effect.provideService(
              Plugins,
              Plugins.of({
                plugins: SubscriptionRef.changes(lists),
                settled: Deferred.await(settled),
              }),
            ),
            Scope.provide(scope),
          );
          yield* Effect.yieldNow.pipe(Effect.repeat({ times: 50 }));
          expect(root.style.getPropertyValue("--background")).toBe("light-dark(#ffffff, #131316)");
          expect(rememberedTokens("a/")).toStrictEqual(Theme.defaults);
          yield* Deferred.succeed(settled, undefined);
          yield* Effect.yieldNow.pipe(Effect.repeat({ times: 50 }));
          expect(root.style.getPropertyValue("--background")).toBe("light-dark(#fdf6e3, #002b36)");
          expect(rememberedTokens("a/")).toStrictEqual(solarized);
          expect(rememberedTokens("b/")).toStrictEqual(Theme.defaults);
          yield* Scope.close(scope, Exit.void);
        }),
    );
  });
});
