import type * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import { KernelApi, type PluginName } from "@usepico/kernel-api";
import type { Enabled } from "./plugin.ts";

export type OffReason =
  | { readonly _tag: "DuplicateName"; readonly name: PluginName }
  | { readonly _tag: "RequiresCycle"; readonly plugins: ReadonlyArray<PluginName> }
  | { readonly _tag: "Requires"; readonly plugins: Arr.NonEmptyReadonlyArray<PluginName> }
  | { readonly _tag: "SetupFailed"; readonly message: string }
  | { readonly _tag: "SetupTimedOut"; readonly after: Duration.Duration };

export type PluginStatus =
  | { readonly _tag: "On" }
  | { readonly _tag: "Off"; readonly reason: OffReason };

export class PluginStatuses extends Context.Service<
  PluginStatuses,
  ReadonlyArray<{ readonly plugin: Enabled; readonly status: PluginStatus }>
>()("@usepico/kernel/PluginStatuses") {}

export const pluginStatuses = (
  statuses: PluginStatuses["Service"],
): Context.Context<PluginStatuses> => Context.make(PluginStatuses, statuses);

export const offMessage = (reason: OffReason): string => {
  switch (reason._tag) {
    case "DuplicateName":
      return reason.name === KernelApi.name
        ? `${KernelApi.name} is the kernel's own plugin name`
        : `another plugin is also named ${reason.name}`;
    case "RequiresCycle":
      return reason.plugins.length === 0
        ? "it requires itself"
        : `it requires ${reason.plugins.join(", which requires ")}, which requires it`;
    case "Requires":
      return `it requires ${reason.plugins.join(" and ")}, which ${reason.plugins.length === 1 ? "is" : "are"} not on`;
    case "SetupFailed":
      return `its setup failed: ${reason.message}`;
    case "SetupTimedOut":
      return `its setup ran longer than ${Duration.format(reason.after)}`;
  }
};
