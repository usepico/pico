import * as Predicate from "effect/Predicate";
import { UiPlugin } from "@usepico/ui/client";
import type { Failure } from "../plugin-source.ts";

// The build of a ./ui exports the CSS of its CSS Modules under this name.
export const stylesheetOf = (exports: unknown) =>
  Predicate.hasProperty(exports, "pico/ui/stylesheet") &&
  typeof exports["pico/ui/stylesheet"] === "string"
    ? exports["pico/ui/stylesheet"]
    : "";

export const uiPluginOf = (plugin: string, exports: unknown): UiPlugin.AnyDefined | Failure => {
  const defined = Predicate.hasProperty(exports, "default") ? exports.default : undefined;
  if (!UiPlugin.isDefined(defined))
    return {
      problem: `the ui module of ${plugin} does not provide a default export made by UiPlugin.define`,
      reason: "it has no default export made by UiPlugin.define",
    };
  if (defined.api.name !== plugin)
    return {
      problem: `the ui module of ${plugin} declares its plugin as ${defined.api.name}, but ${plugin} registered it`,
      reason: `it declares its plugin as ${defined.api.name}, not ${plugin}`,
    };
  return defined;
};
