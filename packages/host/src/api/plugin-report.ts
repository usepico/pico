import * as Schema from "effect/Schema";
import { ActionName, PluginId } from "@pico/plugin-api";

const Located = Schema.Union([
  Schema.TaggedStruct("Directory", { id: PluginId, dir: Schema.String }),
  Schema.TaggedStruct("Builtin", { id: PluginId }),
  Schema.TaggedStruct("Host", { id: PluginId }),
]);
export type Located = typeof Located.Type;

export const HostOffReason = Schema.Union([
  Schema.TaggedStruct("Disabled", { by: Schema.Literals(["Config", "Default"]) }),
  Schema.TaggedStruct("BadSettings", { message: Schema.String }),
  Schema.TaggedStruct("Broken", { message: Schema.String }),
  Schema.TaggedStruct("DuplicateId", { plugins: Schema.NonEmptyArray(Located) }),
  Schema.TaggedStruct("SharedName", {
    name: Schema.String,
    plugins: Schema.NonEmptyArray(Located),
  }),
]);
export type HostOffReason = typeof HostOffReason.Type;

export const CoreOffReason = Schema.Union([
  Schema.TaggedStruct("SetupFailed", { message: Schema.String }),
  Schema.TaggedStruct("SetupTimedOut", { after: Schema.DurationFromMillis }),
  Schema.TaggedStruct("Requires", { plugins: Schema.NonEmptyArray(PluginId) }),
  Schema.TaggedStruct("DuplicateAction", { action: ActionName, plugins: Schema.Array(PluginId) }),
  Schema.TaggedStruct("RequiresCycle", { plugins: Schema.Array(PluginId) }),
  Schema.TaggedStruct("DuplicateProvider", {
    provider: Schema.String,
    plugins: Schema.Array(PluginId),
  }),
  Schema.TaggedStruct("HookOrder", {
    hook: Schema.Literals(["action.call", "context"]),
    conflict: Schema.Literals(["cycle", "wildcard"]),
    plugins: Schema.Array(PluginId),
  }),
]);

const PluginStatus = Schema.Union([
  Schema.TaggedStruct("On", {}),
  Schema.TaggedStruct("Off", { reason: Schema.Union([HostOffReason, CoreOffReason]) }),
]);
export type PluginStatus = typeof PluginStatus.Type;

export const PluginReport = Schema.Union([
  Schema.TaggedStruct("Directory", {
    dir: Schema.String,
    id: Schema.optionalKey(PluginId),
    status: PluginStatus,
  }),
  Schema.TaggedStruct("Builtin", { id: PluginId, status: PluginStatus }),
  Schema.TaggedStruct("Host", { id: PluginId, status: PluginStatus }),
]);
export type PluginReport = typeof PluginReport.Type;
