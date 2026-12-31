import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Theme } from "@usepico/ui/client";
import { loadedFrom } from "./service/contributions/loaded.ts";
import { loadedByName } from "./service/chosen.ts";
import { Plugins } from "./service/plugins.ts";

type Tokens = typeof Theme.defaults;

const valueOf = ({ light, dark }: Tokens[string]) =>
  light === dark ? light : `light-dark(${light}, ${dark})`;

// The rgb of a color as the browser draws it, or undefined for one it does not take: an unaccepted color
// leaves the canvas's fill as it was, so it reads the same over two different fills.
const drawn = (color: string): ReadonlyArray<number> | undefined => {
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (context === null) return undefined;
  const read = (fill: string) => {
    context.fillStyle = fill;
    context.fillStyle = color;
    context.clearRect(0, 0, 1, 1);
    context.fillRect(0, 0, 1, 1);
    return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3));
  };
  const over = read("#000000");
  return over.every((channel, at) => channel === read("#ffffff")[at]) ? over : undefined;
};

const luminanceOf = (rgb: ReadonlyArray<number>) => {
  const [r = 0, g = 0, b = 0] = rgb.map((channel) => {
    const unit = channel / 255;
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

// The root's color-scheme for what the tokens ask: a theme whose background is one color in both appearances
// has only that appearance, so native scrollbars and controls and light-dark() follow its background, and
// any other theme follows the system. The color is read as the browser draws it, in any notation it takes.
const schemeOf = (tokens: Tokens): "light" | "dark" | undefined => {
  const background = tokens["background"];
  if (background === undefined || background.light !== background.dark) return undefined;
  const rgb = drawn(background.light);
  if (rgb === undefined) return undefined;
  return luminanceOf(rgb) > 0.179 ? "light" : "dark";
};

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
  const scheme = schemeOf(tokens);
  if (scheme === undefined) root.style.removeProperty("color-scheme");
  else root.style.setProperty("color-scheme", scheme);
  return names;
};

const rememberedKey = (home: string) => `pico/ui/theme:${home}`;

const isColor = (value: string) => CSS.supports("color", value);

// The tokens the window wrote last for this home, if the device still holds them and they are whole and
// colors the browser takes, and pico/ui's defaults if not.
export const rememberedTokens = (home: string): Tokens => {
  try {
    const text = localStorage.getItem(rememberedKey(home));
    if (text === null) return Theme.defaults;
    const tokens = Schema.decodeSync(Schema.fromJsonString(Theme.value))(text);
    for (const [name, { light }] of Object.entries(Theme.defaults)) {
      const kept = tokens[name];
      if (kept === undefined) return Theme.defaults;
      if (isColor(light) && !(isColor(kept.light) && isColor(kept.dark))) return Theme.defaults;
    }
    return tokens;
  } catch {
    return Theme.defaults;
  }
};

const remember = (home: string, tokens: Tokens) => {
  try {
    localStorage.setItem(rememberedKey(home), JSON.stringify(tokens));
  } catch {
    // A full or blocked store costs only the next start its first colors.
  }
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
// change. Until the plugins have loaded and their Streams of handlers have given their first list, the tokens
// written before stay, so a window that starts on the colors it showed last does not show the defaults in
// between. From then on each value is written, and kept on the device for the next start of this home.
export const showTheme = (root: HTMLElement, before: ReadonlySet<string>, home: string) =>
  Effect.gen(function* () {
    let written = before;
    let held = true;
    let latest: Tokens | undefined;
    const show = (tokens: Tokens) => {
      written = writeTokens(root, tokens, written);
      remember(home, tokens);
    };
    const { plugins, settled } = yield* Plugins;
    const runTheme = yield* Theme.runner.pipe(
      Effect.provideContext(loadedFrom(plugins, Stream.concat(Stream.succeed([]), Stream.never))),
    );
    yield* Effect.forkScoped(
      Stream.runForEach(runTheme(Stream.succeed(Theme.defaults)), (tokens) =>
        Effect.sync(() => {
          if (held) latest = tokens;
          else show(tokens);
        }),
      ),
    );
    yield* Effect.forkScoped(
      Effect.andThen(
        settled,
        Effect.sync(() => {
          held = false;
          if (latest !== undefined) show(latest);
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
