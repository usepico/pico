import * as Effect from "effect/Effect";
import type { PluginId } from "@pico/plugin-api";

export type BootStep =
  | { readonly _tag: "OpenDatabase" }
  | { readonly _tag: "SetUp"; readonly plugin: PluginId }
  | { readonly _tag: "Stop"; readonly plugin: PluginId }
  | { readonly _tag: "Recover" }
  | { readonly _tag: "StartWork" };

export type OnBootStep = (step: BootStep) => Effect.Effect<void>;

export const ignoreBootSteps: OnBootStep = () => Effect.void;
