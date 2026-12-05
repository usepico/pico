import type { PluginId } from "@pico/plugin-api";
import type { Definition } from "./definition.ts";

export type Source =
  | { readonly _tag: "Builtin"; readonly id: PluginId }
  | { readonly _tag: "Directory"; readonly dir: string };

export type Found =
  | { readonly _tag: "Loaded"; readonly source: Source; readonly definition: Definition }
  | {
      readonly _tag: "Broken";
      readonly source: Source;
      readonly id?: PluginId;
      readonly message: string;
    }
  | {
      readonly _tag: "Misnamed";
      readonly source: Source;
      readonly id: PluginId;
      readonly message: string;
    };

export const idOf = (found: Found): PluginId | undefined =>
  found._tag === "Loaded" ? found.definition.api.id : found.id;

export const placeOf = (source: Source) =>
  source._tag === "Builtin" ? "the daemon's builtins" : source.dir;
