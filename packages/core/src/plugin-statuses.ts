import type * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import type { ActionName, PluginId } from "@pico/plugin-api";

export type OffReason =
  | { readonly _tag: "SetupFailed"; readonly message: string }
  | { readonly _tag: "SetupTimedOut"; readonly after: Duration.Duration }
  | { readonly _tag: "Requires"; readonly plugins: Arr.NonEmptyReadonlyArray<PluginId> }
  | {
      readonly _tag: "DuplicateAction";
      readonly action: ActionName;
      readonly plugins: ReadonlyArray<PluginId>;
    }
  | { readonly _tag: "RequiresCycle"; readonly plugins: ReadonlyArray<PluginId> }
  | {
      readonly _tag: "DuplicateProvider";
      readonly provider: string;
      readonly plugins: ReadonlyArray<PluginId>;
    }
  | {
      readonly _tag: "HookOrder";
      readonly hook: "action.call" | "context";
      readonly conflict: "cycle" | "wildcard";
      readonly plugins: ReadonlyArray<PluginId>;
    };

export type PluginStatus =
  | { readonly _tag: "On" }
  | { readonly _tag: "Off"; readonly reason: OffReason };

export class PluginStatuses extends Context.Service<
  PluginStatuses,
  ReadonlyMap<PluginId, PluginStatus>
>()("@pico/core/PluginStatuses") {}

const also = (plugins: ReadonlyArray<PluginId>, verb: string) =>
  `which ${plugins.join(" and ")} also ${plugins.length === 1 ? `${verb}s` : verb}`;

const hookOrderMessage = (reason: Extract<OffReason, { readonly _tag: "HookOrder" }>) => {
  const handlers =
    reason.plugins.length === 0
      ? `its ${reason.hook} handlers`
      : `its ${reason.hook} handlers and those of ${reason.plugins.join(" and ")}`;
  return reason.conflict === "cycle"
    ? `${handlers} order each other in a cycle`
    : `${handlers} ask for an order that before: "*" or after: "*" contradicts`;
};

export const offMessage = (reason: OffReason): string => {
  switch (reason._tag) {
    case "SetupFailed":
      return `its setup failed: ${reason.message}`;
    case "SetupTimedOut":
      return `its setup ran longer than ${Duration.format(reason.after)}`;
    case "Requires":
      return `it requires ${reason.plugins.join(" and ")}, which ${reason.plugins.length === 1 ? "is" : "are"} not on`;
    case "DuplicateAction":
      return reason.plugins.length === 0
        ? `it defines the action ${reason.action} more than once`
        : `it defines the action ${reason.action}, ${also(reason.plugins, "define")}`;
    case "RequiresCycle":
      return reason.plugins.length === 0
        ? "it requires itself"
        : `it requires ${reason.plugins.join(", which requires ")}, which requires it`;
    case "DuplicateProvider":
      return reason.plugins.length === 0
        ? `it registers the provider ${reason.provider} more than once`
        : `it registers the provider ${reason.provider}, ${also(reason.plugins, "register")}`;
    case "HookOrder":
      return hookOrderMessage(reason);
  }
};

export const pluginStatuses = (
  statuses: ReadonlyMap<PluginId, PluginStatus>,
): Context.Context<PluginStatuses> => Context.make(PluginStatuses, statuses);
