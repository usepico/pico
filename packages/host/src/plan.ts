import type { HostPlugin } from "./host-plugin.ts";
import type { PicoToml, Table } from "./pico-toml/pico-toml.ts";

// Why a plugin is off, and whether that is a problem rather than what pico.toml or the plugin chose.
export interface Off {
  readonly reason: string;
  readonly problem: boolean;
  // True when the plugin is off only because this start runs restricted.
  readonly restricted: boolean;
}

export type Decision = { readonly _tag: "Start" } | ({ readonly _tag: "Off" } & Off);

export interface Unloaded extends Off {
  readonly package: string;
}

export interface Plan {
  readonly plugins: ReadonlyArray<{ readonly plugin: HostPlugin; readonly decision: Decision }>;
  readonly unloaded: ReadonlyArray<Unloaded>;
  readonly warnings: ReadonlyArray<string>;
}

export const problem = (reason: string): Off => ({ reason, problem: true, restricted: false });

const chosen = (reason: string): Off => ({ reason, problem: false, restricted: false });

export const restrictedOff: Off = {
  reason: "pico runs restricted",
  problem: true,
  restricted: true,
};

// What a table's enabled alone chooses. Only the settings page reaches a table with a bad enabled, and
// there it counts as not on.
export const switchedOff = (table: Table): Off | undefined =>
  table.enabled === false ? chosen("disabled in pico.toml") : undefined;

const offByDefault = (table: Table, defaultEnabled: boolean): Off | undefined =>
  table.enabled === undefined && !defaultEnabled ? chosen("off by default") : undefined;

export const isChosenOn = (table: Table, defaultEnabled: boolean): boolean =>
  table.enabled === undefined ? defaultEnabled : table.enabled === true;

const off = (why: Off): Decision => ({ _tag: "Off", ...why });

const decide = ({ definition }: HostPlugin, table: Table): Decision => {
  const unchosen = switchedOff(table) ?? offByDefault(table, definition.defaultEnabled);
  return unchosen === undefined ? { _tag: "Start" } : off(unchosen);
};

const strayKeys = (name: string, table: Table): ReadonlyArray<string> => {
  const stray = Object.keys(table).filter((key) => key !== "enabled");
  return stray.length === 0
    ? []
    : [
        `[plugins."${name}"] unknown ${stray.length === 1 ? "key" : "keys"} ${stray.join(", ")}: a plugin's table takes only enabled`,
      ];
};

export const planOf = (
  toml: PicoToml,
  plugins: ReadonlyArray<HostPlugin>,
  unloaded: ReadonlyArray<Unloaded> = [],
): Plan => {
  const packages = new Set([...plugins, ...unloaded].map((plugin) => plugin.package));
  return {
    plugins: plugins.map((plugin) => ({
      plugin,
      decision: decide(plugin, toml.plugins.get(plugin.package) ?? {}),
    })),
    unloaded,
    warnings: [
      ...[...toml.plugins.keys()]
        .filter((name) => !packages.has(name))
        .map((name) => `[plugins."${name}"] matches no plugin`),
      ...[...toml.plugins]
        .filter(([name]) => packages.has(name))
        .flatMap(([name, table]) => strayKeys(name, table)),
      ...toml.unknownKeys.map((key) => `pico.toml: unknown key ${key}`),
    ],
  };
};
