import type * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { PluginId } from "@pico/plugin-api";

export type OffReason =
  | { readonly _tag: "SetupFailed"; readonly message: string }
  | { readonly _tag: "SetupTimedOut"; readonly after: Duration.Duration }
  | { readonly _tag: "Requires"; readonly plugins: Arr.NonEmptyReadonlyArray<PluginId> };

export type PluginStatus =
  | { readonly _tag: "On" }
  | { readonly _tag: "Off"; readonly reason: OffReason };

export class PluginStatuses extends Context.Service<
  PluginStatuses,
  ReadonlyMap<PluginId, PluginStatus>
>()("@pico/core/PluginStatuses") {}

export const offMessage = (reason: OffReason): string => {
  switch (reason._tag) {
    case "SetupFailed":
      return `its setup failed: ${reason.message}`;
    case "SetupTimedOut":
      return `its setup ran longer than ${Duration.format(reason.after)}`;
    case "Requires":
      return `it requires ${reason.plugins.join(" and ")}, which ${reason.plugins.length === 1 ? "is" : "are"} not on`;
  }
};

export const pluginStatuses = <E, R>(
  load: Effect.Effect<ReadonlyMap<PluginId, PluginStatus>, E, R>,
) => Layer.effect(PluginStatuses, load);
