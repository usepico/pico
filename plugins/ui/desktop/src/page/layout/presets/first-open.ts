import { type Plugin, presetsOf, type ReadyPreset, stillLoading } from "@usepico/ui-page/front-end";
import { panelsOf, type Space } from "../space.ts";
import { sidebarOf } from "../sidebar/sidebar.ts";

// What the first open waits for: the hook's value and the preset it names, from the plugins that have
// loaded. A preset that no loaded plugin offers is not missing while a plugin is still loading.
export type Resolved =
  | { readonly _tag: "Waiting" }
  | { readonly _tag: "Blank" }
  | { readonly _tag: "Preset"; readonly preset: ReadyPreset };

export const resolveFirstOpen = (plugins: ReadonlyArray<Plugin>, id: string | null): Resolved => {
  const preset = id === null ? undefined : presetsOf(plugins).find((each) => each.id === id);
  if (preset !== undefined) return { _tag: "Preset", preset };
  return stillLoading(plugins) ? { _tag: "Waiting" } : { _tag: "Blank" };
};

export const firstSpace = "Space 1";

// Whether the Spaces are what a first open starts with, so that nothing the user did is in them.
export const isPristine = (spaces: ReadonlyArray<Space>) => {
  const [only, ...more] = spaces;
  return (
    only !== undefined &&
    more.length === 0 &&
    only.title === firstSpace &&
    only.blank &&
    sidebarOf(only) === undefined &&
    (panelsOf(only) ?? []).every(({ tabs }) => tabs.length === 0)
  );
};
