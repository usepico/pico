import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Core from "@pico/core";
import { PluginId } from "@pico/plugin-api";
import type { BootWarning } from "./api/boot-warning.ts";
import { CoreOffReason, type PluginReport, type PluginStatus } from "./api/plugin-report.ts";
import { type Found, idOf, type Source } from "./found-plugin.ts";
import { isTable, type PicoToml } from "./api/pico-toml.ts";
import type { Planned } from "./plan.ts";
import { nameOf } from "./plugin-name.ts";

export class HostPluginOff extends Schema.TaggedError<
  HostPluginOff,
  { readonly brand: unique symbol }
>()("HostPluginOff", { id: PluginId, reason: CoreOffReason }) {
  override get message() {
    return `${this.id} is part of the host and must be on, but ${Core.offMessage(this.reason)}`;
  }
}

export class BootReport extends Context.Service<
  BootReport,
  {
    readonly plugins: ReadonlyArray<PluginReport>;
    readonly warnings: ReadonlyArray<BootWarning>;
  }
>()("@pico/host/BootReport") {}

export interface Boot {
  readonly report: BootReport["Service"];
  readonly hooks: Core.HookOrders["Service"];
  readonly settings: ReadonlyMap<PluginId, unknown>;
}

const isPluginId = Schema.is(PluginId);

const ignored = (table: unknown): boolean =>
  table !== undefined &&
  !(isTable(table) && Object.entries(table).every(([key, on]) => key === "enabled" && on === true));

export const bootWarnings = (
  path: Path.Path,
  toml: PicoToml,
  hosted: ReadonlyArray<PluginId>,
  found: ReadonlyArray<Found>,
): ReadonlyArray<BootWarning> => {
  const known = new Set<string>([...hosted, ...found.flatMap((plugin) => idOf(plugin) ?? [])]);
  const unloaded = (key: string) =>
    isPluginId(key)
      ? found.flatMap((plugin) =>
          plugin._tag !== "Loaded" &&
          plugin.source._tag === "Directory" &&
          path.basename(plugin.source.dir) === nameOf(key)
            ? [plugin.source.dir]
            : [],
        )
      : [];
  return [
    ...toml.unknownKeys.map((key) => ({ _tag: "UnknownKey", key }) as const),
    ...[...toml.plugins.keys()]
      .filter((id) => !known.has(id))
      .map((id) => ({ _tag: "UnknownPlugin", id, unloaded: unloaded(id) }) as const),
    ...hosted
      .filter((id) => ignored(toml.plugins.get(id)))
      .map((id) => ({ _tag: "IgnoredTable", id }) as const),
  ];
};

const rowOf = (source: Source, id: PluginId | undefined, status: PluginStatus): PluginReport =>
  source._tag === "Builtin"
    ? { _tag: "Builtin", id: source.id, status }
    : { _tag: "Directory", dir: source.dir, ...(id === undefined ? {} : { id }), status };

export const bootReport = (
  hosted: ReadonlyArray<PluginId>,
  planned: ReadonlyArray<Planned>,
  warnings: ReadonlyArray<BootWarning>,
  booted: Deferred.Deferred<Boot>,
) =>
  Layer.effect(
    BootReport,
    Effect.gen(function* () {
      const statuses = yield* Core.PluginStatuses;
      const started = (id: PluginId) => {
        const status = statuses.get(id);
        return status === undefined
          ? Effect.die(new Error(`core reported no status for ${id}, which the host started`))
          : Effect.succeed(status);
      };
      const hostRows = yield* Effect.forEach(hosted, (id) =>
        Effect.flatMap(started(id), (status) =>
          status._tag === "On"
            ? Effect.succeed<PluginReport>({ _tag: "Host", id, status })
            : Effect.fail(new HostPluginOff({ id, reason: status.reason })),
        ),
      );
      const foundRows = yield* Effect.forEach(planned, (plan) =>
        plan._tag === "Off"
          ? Effect.succeed(rowOf(plan.source, plan.id, { _tag: "Off", reason: plan.reason }))
          : Effect.map(started(plan.definition.api.id), (status) =>
              rowOf(plan.source, plan.definition.api.id, status),
            ),
      );
      const report = { plugins: [...hostRows, ...foundRows], warnings };
      const settings = new Map(
        planned.flatMap((plan) =>
          plan._tag === "Start" && statuses.get(plan.definition.api.id)?._tag === "On"
            ? [[plan.definition.api.id, plan.settings] as const]
            : [],
        ),
      );
      yield* Deferred.succeed(booted, { report, hooks: yield* Core.HookOrders, settings });
      return report;
    }),
  );
