import { type Plugin, presetsOf, type ReadyPreset, stillLoading } from "@usepico/ui-page/front-end";
import { panelsOf, type Space } from "../space.ts";
import { sidebarOf } from "../sidebar/sidebar.ts";

// What the first open waits for: the hook's value and the preset it names, from the plugins that have
// loaded. A plugin that is still loading may change the hook, so nothing is decided while one is.
export type Resolved =
  | { readonly _tag: "Waiting" }
  | { readonly _tag: "Blank" }
  | { readonly _tag: "Preset"; readonly preset: ReadyPreset };

export const resolveFirstOpen = (plugins: ReadonlyArray<Plugin>, id: string | null): Resolved => {
  if (stillLoading(plugins)) return { _tag: "Waiting" };
  const preset = id === null ? undefined : presetsOf(plugins).find((each) => each.id === id);
  return preset === undefined ? { _tag: "Blank" } : { _tag: "Preset", preset };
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
