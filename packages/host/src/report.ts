import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import * as Kernel from "@usepico/kernel";
import type { HostPlugin } from "./host-plugin.ts";
import type { PicoToml } from "./pico-toml/pico-toml.ts";
import { isChosenOn, type Off, type Plan } from "./plan.ts";

export type Status = { readonly _tag: "On" } | ({ readonly _tag: "Off" } & Off);

export interface Row {
  readonly package: string;
  readonly name: string | undefined;
  readonly status: Status;
}

// What the start knows of one package for a client that turns plugins on and off.
export interface StartedSwitch {
  readonly package: string;
  readonly name: string | undefined;
  // The plugin names its definition requires, or undefined when its code did not load.
  readonly requires: ReadonlyArray<string> | undefined;
  readonly defaultEnabled: boolean;
  readonly enabledAtStart: boolean;
  // Whether the package is one of pico's own, as opposed to a user plugin under a scope pico's own use.
  readonly own: boolean;
  // The description in its package.json, when it has one.
  readonly description: string | undefined;
}

export class Report extends Context.Service<
  Report,
  {
    readonly page: string;
    readonly plugins: ReadonlyArray<Row>;
    readonly switches: ReadonlyArray<StartedSwitch>;
    readonly warnings: ReadonlyArray<string>;
  }
>()("@usepico/host/Report") {}

const byPackage = Order.mapInput(Order.String, (row: { readonly package: string }) => row.package);

const packageOfOwn = (name: string) => `@usepico/${name.replace(/^pico\//u, "")}`;

// The inverse of packageOfOwn, which tells the name of a plugin of pico's own that did not load.
const nameOfOwn = (pkg: string) =>
  pkg.startsWith("@usepico/") ? `pico/${pkg.slice("@usepico/".length)}` : undefined;

export const reportLayer = ({
  descriptions,
  own,
  page,
  plan,
  started,
  toml,
}: {
  readonly page: string;
  readonly plan: Plan;
  readonly toml: PicoToml;
  readonly started: ReadonlyMap<HostPlugin, Kernel.Enabled>;
  // The packages of pico's own plugins.
  readonly own: ReadonlySet<string>;
  // The description in each package's package.json, by package.
  readonly descriptions: ReadonlyMap<string, string>;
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
                  restricted: false,
                },
          ),
        );
      });
      const nameOfUnloaded = (pkg: string) => (own.has(pkg) ? nameOfOwn(pkg) : undefined);
      const unloaded = plan.unloaded.map(({ package: pkg, ...off }): Row => ({
        package: pkg,
        name: nameOfUnloaded(pkg),
        status: { _tag: "Off", ...off },
      }));
      // One entry per package, the loaded plugin when two share it. The default of one that did not
      // load is unknown, and counts as on.
      const known = new Map<
        string,
        Omit<StartedSwitch, "enabledAtStart" | "description" | "own">
      >();
      for (const { package: pkg } of plan.unloaded)
        known.set(pkg, {
          package: pkg,
          name: nameOfUnloaded(pkg),
          requires: undefined,
          defaultEnabled: true,
        });
      for (const { plugin } of plan.plugins)
        known.set(plugin.package, {
          package: plugin.package,
          name: plugin.definition.api.name,
          requires: plugin.definition.requires.map((api) => api.name),
          defaultEnabled: plugin.definition.defaultEnabled,
        });
      return Report.of({
        page,
        plugins: Arr.sort([...rows, ...unloaded], byPackage),
        switches: Arr.sort(
          [...known.values()].map((one) => ({
            ...one,
            own: own.has(one.package),
            description: descriptions.get(one.package),
            enabledAtStart: isChosenOn(toml.plugins.get(one.package) ?? {}, one.defaultEnabled),
          })),
          byPackage,
        ),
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
