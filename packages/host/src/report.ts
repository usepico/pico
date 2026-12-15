import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import * as Kernel from "@usepico/kernel";
import type { HostPlugin } from "./host-plugin.ts";
import type { Plan } from "./plan.ts";

export type Status = { readonly _tag: "On" } | { readonly _tag: "Off"; readonly reason: string };

export interface Row {
  readonly package: string;
  readonly name: string | undefined;
  readonly status: Status;
}

export class Report extends Context.Service<
  Report,
  { readonly plugins: ReadonlyArray<Row>; readonly warnings: ReadonlyArray<string> }
>()("@usepico/host/Report") {}

const byPackage = Order.mapInput(Order.String, (row: Row) => row.package);

const kernelStatus = (status: Kernel.PluginStatus): Status =>
  status._tag === "On" ? status : { _tag: "Off", reason: Kernel.offMessage(status.reason) };

export const reportLayer = (plan: Plan, started: ReadonlyMap<HostPlugin, Kernel.Enabled>) =>
  Layer.effect(
    Report,
    Effect.gen(function* () {
      const statuses = new Map(
        (yield* Kernel.PluginStatuses).map(({ plugin, status }) => [plugin, status] as const),
      );
      const rows = yield* Effect.forEach(plan.plugins, ({ plugin, decision }) => {
        const row = (status: Status): Row => ({
          package: plugin.package,
          name: plugin.definition.api.name,
          status,
        });
        if (decision._tag === "Off")
          return Effect.succeed(row({ _tag: "Off", reason: decision.reason }));
        const entry = started.get(plugin);
        const status = entry === undefined ? undefined : statuses.get(entry);
        return status === undefined
          ? Effect.die(`the kernel reported no status for ${plugin.package}`)
          : Effect.succeed(row(kernelStatus(status)));
      });
      const unloaded = plan.unloaded.map(({ package: pkg, reason }): Row => ({
        package: pkg,
        name: undefined,
        status: { _tag: "Off", reason },
      }));
      return Report.of({
        plugins: Arr.sort([...rows, ...unloaded], byPackage),
        warnings: plan.warnings,
      });
    }),
  );

export const reportText = (report: Report["Service"]): string => {
  const width = (column: (row: Row) => string) =>
    Math.max(0, ...report.plugins.map((row) => column(row).length));
  const packages = width((row) => row.package);
  const nameOf = (row: Row) => row.name ?? "-";
  const names = width(nameOf);
  return [
    ...report.plugins.map(
      (row) =>
        `${row.package.padEnd(packages)}  ${nameOf(row).padEnd(names)}  ${row.status._tag === "On" ? "on" : `off  ${row.status.reason}`}`,
    ),
    ...report.warnings.map((warning) => `warning: ${warning}`),
  ].join("\n");
};
