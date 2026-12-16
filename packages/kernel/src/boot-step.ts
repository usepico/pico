import * as Effect from "effect/Effect";
import type { PluginName } from "@usepico/kernel-api";

export type BootStep =
  | { readonly _tag: "SetUp"; readonly plugin: PluginName }
  | { readonly _tag: "Stop"; readonly plugin: PluginName }
  | { readonly _tag: "Started" };

export type OnBootStep = (step: BootStep) => Effect.Effect<void>;

export const ignoreBootSteps: OnBootStep = () => Effect.void;
