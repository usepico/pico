// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Theme } from "@usepico/ui/client";
import { type Plugin, Plugins } from "@usepico/ui-page/front-end";
import { showTheme, writeTokens } from "@usepico/ui-page/theme";

type Tokens = typeof Theme.defaults;

const loaded = (
  plugin: string,
  {
    stylesheet = "",
    theme,
  }: { readonly stylesheet?: string; readonly theme?: (tokens: Tokens) => Tokens },
): Plugin => ({
  _tag: "Loaded",
  plugin: plugin as Plugin["plugin"],
  sha256: "a".repeat(64) as Plugin["sha256"],
  context: Context.empty(),
  replaces: Context.empty(),
  tabs: [],
  openers: Stream.empty,
  sidebars: [],
  titles: [],
  hooks: theme === undefined ? [] : [Theme.on("filter", theme)],
  stylesheet,
  hold: Effect.succeed(true),
});

const broken = (plugin: string): Plugin => ({
  _tag: "Broken",
  plugin: plugin as Plugin["plugin"],
  sha256: "b".repeat(64) as Plugin["sha256"],
  problem: "it failed",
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
        yield* showTheme(root, written).pipe(
          Effect.provideService(Plugins, Plugins.of({ plugins: SubscriptionRef.changes(lists) })),
          Scope.provide(scope),
        );
        const settled = (check: () => boolean) =>
          Effect.yieldNow.pipe(Effect.repeat({ until: check, times: 1_000 }));
        yield* settled(() => property("--card").includes("#eee8d5"));
        expect(property("--card")).toBe("light-dark(#eee8d5, #073642)");
        expect(property("--acme-solarized-ui-glow")).toBe("#b58900");
        expect(property("--background")).toBe("light-dark(#ffffff, #09090b)");
        expect(pluginStyles()).toStrictEqual([
          ["acme/hover-ui", ".acme_hover-ui__0_row:hover{background:var(--muted)}"],
          ["acme/solarized-ui", ".acme_solarized-ui__0_row{color:var(--primary)}"],
        ]);

        yield* SubscriptionRef.set(lists, [loaded("acme/plain-ui", {})]);
        yield* settled(() => !property("--card").includes("#eee8d5"));
        expect(property("--card")).toBe("light-dark(#f4f4f5, #18181b)");
        expect(property("--acme-solarized-ui-glow")).toBe("");
        expect(pluginStyles()).toStrictEqual([]);
        yield* Scope.close(scope, Exit.void);
      }),
  );
});
