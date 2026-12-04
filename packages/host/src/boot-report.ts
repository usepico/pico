import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Core from "@pico/core";
import { PluginId } from "@pico/plugin-api";
import type { PicoToml } from "./pico-toml.ts";
import type { Planned } from "./plan.ts";
import { type Found, idOf } from "./plugin-dirs.ts";
import { nameOf } from "./plugin-name.ts";

export type HostOffReason =
  | { readonly _tag: "Disabled"; readonly by: "Config" | "Default" }
  | { readonly _tag: "BadSettings"; readonly message: string }
  | { readonly _tag: "Broken"; readonly message: string };

export type OffReason = HostOffReason | Core.OffReason;

export type PluginStatus =
  | { readonly _tag: "On" }
  | { readonly _tag: "Off"; readonly reason: OffReason };

export interface PluginReport {
  readonly dir: string;
  readonly id?: PluginId;
  readonly status: PluginStatus;
}

export type BootWarning =
  | { readonly _tag: "UnknownKey"; readonly key: string }
  | {
      readonly _tag: "UnknownPlugin";
      readonly id: string;
      readonly unloaded: ReadonlyArray<string>;
    };

export class BootReport extends Context.Service<
  BootReport,
  {
    readonly plugins: ReadonlyArray<PluginReport>;
    readonly warnings: ReadonlyArray<BootWarning>;
  }
>()("@pico/host/BootReport") {}

const isPluginId = Schema.is(PluginId);

export const bootWarnings = (
  path: Path.Path,
  toml: PicoToml,
  found: ReadonlyArray<Found>,
): ReadonlyArray<BootWarning> => {
  const known = new Set<string>(found.flatMap((plugin) => idOf(plugin) ?? []));
  const unloaded = (key: string) =>
    isPluginId(key)
      ? found.flatMap((plugin) =>
          plugin._tag !== "Loaded" && path.basename(plugin.dir) === nameOf(key) ? [plugin.dir] : [],
        )
      : [];
  return [
    ...toml.unknownKeys.map((key) => ({ _tag: "UnknownKey", key }) as const),
    ...[...toml.plugins.keys()]
      .filter((id) => !known.has(id))
      .map((id) => ({ _tag: "UnknownPlugin", id, unloaded: unloaded(id) }) as const),
  ];
};

export const bootReport = (planned: ReadonlyArray<Planned>, warnings: ReadonlyArray<BootWarning>) =>
  Layer.effect(
    BootReport,
    Effect.gen(function* () {
      const statuses = yield* Core.PluginStatuses;
      const plugins = yield* Effect.forEach(planned, (plan): Effect.Effect<PluginReport> => {
        if (plan._tag === "Off") {
          const { dir, id, reason } = plan;
          return Effect.succeed({
            dir,
            ...(id === undefined ? {} : { id }),
            status: { _tag: "Off", reason },
          });
        }
        const id = plan.definition.api.id;
        const status = statuses.get(id);
        return status === undefined
          ? Effect.die(new Error(`core reported no status for ${id}, which the host started`))
          : Effect.succeed({ dir: plan.dir, id, status });
      });
      return { plugins, warnings };
    }),
  );
