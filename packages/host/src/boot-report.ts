import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Core from "@pico/core";
import type { PluginId } from "@pico/plugin-api";
import type { Planned } from "./plan.ts";

export type HostOffReason =
  | { readonly _tag: "Disabled" }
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

export interface BootWarning {
  readonly _tag: "UnknownPlugin";
  readonly id: string;
}

export class BootReport extends Context.Service<
  BootReport,
  {
    readonly plugins: ReadonlyArray<PluginReport>;
    readonly warnings: ReadonlyArray<BootWarning>;
  }
>()("@pico/host/BootReport") {}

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
