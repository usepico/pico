import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import * as Kernel from "@usepico/kernel";
import type { HostPlugin } from "./host-plugin.ts";
import type { Off, Plan } from "./plan.ts";

export type Status = { readonly _tag: "On" } | ({ readonly _tag: "Off" } & Off);

export interface Row {
  readonly package: string;
  readonly name: string | undefined;
  readonly status: Status;
}

export class Report extends Context.Service<
  Report,
  {
    readonly page: string;
    readonly plugins: ReadonlyArray<Row>;
    readonly warnings: ReadonlyArray<string>;
  }
>()("@usepico/host/Report") {}

const byPackage = Order.mapInput(Order.String, (row: Row) => row.package);

const packageOfOwn = (name: string) => `@usepico/${name.replace(/^pico\//u, "")}`;

export const reportLayer = ({
  own,
  page,
  plan,
  started,
}: {
  readonly page: string;
  readonly plan: Plan;
  readonly started: ReadonlyMap<HostPlugin, Kernel.Enabled>;
  // The packages of pico's own plugins.
  readonly own: ReadonlySet<string>;
}) =>
  Layer.effect(
    Report,
    Effect.gen(function* () {
      const statuses = new Map(
        (yield* Kernel.PluginStatuses).map(({ plugin, status }) => [plugin, status] as const),
      );
      const statusOf = (plugin: HostPlugin) => {
        const entry = started.get(plugin);
        return entry === undefined ? undefined : statuses.get(entry);
      };
      const chosen = new Set(
        [
          ...plan.unloaded.map((off) => ({ package: off.package, off })),
          ...plan.plugins.flatMap(({ plugin, decision }) =>
            decision._tag === "Off" ? [{ package: plugin.package, off: decision }] : [],
          ),
        ].flatMap((plugin) => (plugin.off.problem ? [] : [plugin.package])),
      );
      const loaded = new Map(plan.plugins.map(({ plugin }) => [plugin.package, plugin]));
      // Switching one of pico's own plugins off is also the choice to go without those of its own that
      // need it. A plugin pico.toml turns off is not loaded, so only its package tells which it is.
      const isChosen = (pkg: string): boolean => {
        if (!own.has(pkg)) return false;
        if (chosen.has(pkg)) return true;
        const plugin = loaded.get(pkg);
        const status = plugin === undefined ? undefined : statusOf(plugin);
        return (
          status?._tag === "Off" &&
          status.reason._tag === "Requires" &&
          status.reason.plugins.every((name) => isChosen(packageOfOwn(name)))
        );
      };
      const rows = yield* Effect.forEach(plan.plugins, ({ plugin, decision }) => {
        const row = (status: Status): Row => ({
          package: plugin.package,
          name: plugin.definition.api.name,
          status,
        });
        if (decision._tag === "Off") return Effect.succeed(row(decision));
        const status = statusOf(plugin);
        if (status === undefined)
          return Effect.die(`the kernel reported no status for ${plugin.package}`);
        return Effect.succeed(
          row(
            status._tag === "On"
              ? status
              : {
                  _tag: "Off",
                  reason: Kernel.offMessage(status.reason),
                  problem: !isChosen(plugin.package),
                },
          ),
        );
      });
      const unloaded = plan.unloaded.map(({ package: pkg, ...off }): Row => ({
        package: pkg,
        name: undefined,
        status: { _tag: "Off", ...off },
      }));
      return Report.of({
        page,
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
