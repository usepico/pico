import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Theme } from "@usepico/ui/client";
import { loadedFrom } from "./service/contributions/loaded.ts";
import { loadedByName } from "./service/chosen.ts";
import { Plugins } from "./service/plugins.ts";

type Tokens = typeof Theme.defaults;

const valueOf = ({ light, dark }: Tokens[string]) =>
  light === dark ? light : `light-dark(${light}, ${dark})`;

// Writes each token as a custom property of root, and removes the ones written before that tokens
// no longer has. Answers the names it wrote.
export const writeTokens = (
  root: HTMLElement,
  tokens: Tokens,
  written: ReadonlySet<string> = new Set(),
): ReadonlySet<string> => {
  const names = new Set(Object.keys(tokens).map((name) => `--${name}`));
  for (const name of written) if (!names.has(name)) root.style.removeProperty(name);
  for (const [name, value] of Object.entries(tokens))
    root.style.setProperty(`--${name}`, valueOf(value));
  return names;
};

// An unregistered custom property reads back as the text it was given, so pico/ui's color tokens
// are registered as colors, which read back as the color the appearance resolves them to.
export const registerColors = () => {
  for (const [name, { light }] of Object.entries(Theme.defaults))
    if (CSS.supports("color", light))
      CSS.registerProperty({
        name: `--${name}`,
        syntax: "<color>",
        inherits: true,
        initialValue: light,
      });
};

// The theme hook's value with every loaded plugin's handlers on root, over pico/ui's defaults and the
// tokens written before, and each plugin's stylesheet in a <style> of its own, each time the plugins
// change.
export const showTheme = (root: HTMLElement, before: ReadonlySet<string>) =>
  Effect.gen(function* () {
    let written = before;
    const { plugins } = yield* Plugins;
    const runTheme = yield* Theme.runner.pipe(
      Effect.provideContext(loadedFrom(plugins, Stream.concat(Stream.succeed([]), Stream.never))),
    );
    yield* Effect.forkScoped(
      Stream.runForEach(runTheme(Stream.succeed(Theme.defaults)), (tokens) =>
        Effect.sync(() => {
          written = writeTokens(root, { ...Theme.defaults, ...tokens }, written);
        }),
      ),
    );
    yield* Effect.forkScoped(
      Stream.runForEach(plugins, (list) =>
        Effect.sync(() => {
          const styled = loadedByName(list).filter(({ stylesheet }) => stylesheet !== "");
          const styles = styled.map(({ plugin, stylesheet }) => {
            const style = document.createElement("style");
            style.dataset["plugin"] = plugin;
            style.textContent = stylesheet;
            return style;
          });
          for (const old of document.head.querySelectorAll("style[data-plugin]")) old.remove();
          document.head.append(...styles);
        }),
      ),
    );
  });
