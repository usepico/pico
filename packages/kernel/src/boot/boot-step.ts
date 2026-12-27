import * as Effect from "effect/Effect";
import type { PluginName, StartProblem } from "@usepico/kernel-api";

export type BootStep =
  | { readonly _tag: "SetUp"; readonly plugin: PluginName }
  | { readonly _tag: "Refused"; readonly problems: ReadonlyArray<StartProblem> }
  | { readonly _tag: "Started" };

export type OnBootStep = (step: BootStep) => Effect.Effect<void>;

export const ignoreBootSteps: OnBootStep = () => Effect.void;
