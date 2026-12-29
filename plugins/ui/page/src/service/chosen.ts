import type * as Context from "effect/Context";
import type { Plugin } from "./plugins.ts";

type Loaded = Extract<Plugin, { readonly _tag: "Loaded" }>;

export const loadedByName = (plugins: ReadonlyArray<Plugin>) =>
  plugins
    .filter((plugin) => plugin._tag === "Loaded")
    .toSorted((a, b) => (a.plugin < b.plugin ? -1 : a.plugin > b.plugin ? 1 : 0));

interface Provider {
  readonly plugin: Loaded;
  readonly implementation: unknown;
}

export interface Chosen {
  // Each Feature name a tab may show, with the plugin whose implementation the window gives it.
  readonly features: ReadonlyMap<string, Provider>;
  // What the + menu says about the choice.
  readonly notices: ReadonlyArray<string>;
}

const featureKey = "feature/";

const featuresIn = (context: Context.Context<never>): ReadonlyArray<readonly [string, unknown]> =>
  Array.from(context.mapUnsafe).flatMap(([key, implementation]) =>
    key.startsWith(featureKey) ? [[key.slice(featureKey.length), implementation] as const] : [],
  );

const listed = (names: ReadonlyArray<string>) =>
  names.length <= 2
    ? names.join(" and ")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;

const original = "/original";

// A Feature belongs to the plugin whose name it starts with. Its owner's implementation shows unless
// exactly one other plugin replaces it, and stays available to that replacer as <name>/original.
export const chooseFeatures = (plugins: ReadonlyArray<Plugin>): Chosen => {
  const notices: Array<string> = [];
  const owned = new Map<string, Provider>();
  const replacers = new Map<string, Array<Provider>>();
  for (const plugin of loadedByName(plugins)) {
    const own = `${plugin.plugin}/`;
    for (const [name, implementation] of featuresIn(plugin.context)) {
      if (name.endsWith(original))
        notices.push(
          `${plugin.plugin} provides ${name}, whose ${original} suffix the window keeps for UiPlugin.original, so the window leaves it out; to provide it, give it another name`,
        );
      else if (name.startsWith(own)) owned.set(name, { plugin, implementation });
      else
        notices.push(
          `${plugin.plugin} provides ${name}, which is outside ${own}, so the window leaves it out; to replace another plugin's Feature, name it in replaces`,
        );
    }
    for (const [name, implementation] of featuresIn(plugin.replaces))
      if (name.startsWith(own))
        notices.push(
          `${plugin.plugin} replaces ${name}, which is its own, so the window leaves it out; to provide its own Feature, name it in features`,
        );
      else replacers.set(name, [...(replacers.get(name) ?? []), { plugin, implementation }]);
  }
  const features = new Map(owned);
  for (const [name, owner] of owned) features.set(`${name}/original`, owner);
  for (const [name, all] of replacers) {
    const names = listed(all.map(({ plugin }) => plugin.plugin));
    const base = name.endsWith(original) ? name.slice(0, -original.length) : undefined;
    const kept = base === undefined ? undefined : owned.get(base);
    const only = all.length === 1 ? all[0] : undefined;
    if (kept !== undefined)
      notices.push(
        `${names} ${only === undefined ? "replace" : "replaces"} ${name}, which holds the implementation of ${kept.plugin.plugin} while it is loaded, so the window leaves ${only === undefined ? "them" : "it"} out; to change ${base}, replace it instead`,
      );
    else if (only !== undefined) {
      features.set(name, only);
      notices.push(`${only.plugin.plugin} replaces ${name}`);
    } else {
      const owner = owned.get(name);
      notices.push(
        `${names} each replace ${name}, so ${
          owner === undefined
            ? "no plugin provides it"
            : `the window uses the one of ${owner.plugin.plugin}`
        }; turn off all but one of them in pico.toml`,
      );
    }
  }
  return { features, notices };
};
