import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaParser from "effect/SchemaParser";
import type { HostPlugin } from "./host-plugin.ts";
import { messageOf } from "./issue-message.ts";
import type { PicoToml, Table } from "./pico-toml.ts";

// Why a plugin is off, and whether that is a problem rather than what pico.toml or the plugin chose.
export interface Off {
  readonly reason: string;
  readonly problem: boolean;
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

const Switch = Schema.Struct({ enabled: Schema.optionalKey(Schema.Boolean) });

export const problem = (reason: string): Off => ({ reason, problem: true });

const chosen = (reason: string): Off => ({ reason, problem: false });

// What a table's enabled alone decides, which the host reads before it imports a plugin from disk. A
// plugin's table takes enabled only: every other setting is in pico/settings.
export const switchedOff = (table: Table): Off | undefined => {
  const unknown = Object.keys(table).filter((key) => key !== "enabled");
  if (unknown.length > 0)
    return problem(
      `unknown ${unknown.length === 1 ? "key" : "keys"} ${unknown.join(", ")}: a plugin's table takes only enabled`,
    );
  const onOff = SchemaParser.decodeResult(Switch)(table);
  if (Result.isFailure(onOff)) return problem(`bad table: ${messageOf(onOff.failure)}`);
  if (onOff.success.enabled === false) return chosen("disabled in pico.toml");
  return undefined;
};

// What a table chooses for a plugin whose own default is defaultEnabled. A bad enabled is not on.
const offByChoice = (table: Table, defaultEnabled: boolean): Off | undefined => {
  const switched = switchedOff(table);
  if (switched !== undefined) return switched;
  if (table.enabled === undefined && !defaultEnabled) return chosen("off by default");
  return undefined;
};

export const isChosenOn = (table: Table, defaultEnabled: boolean): boolean =>
  offByChoice(table, defaultEnabled) === undefined;

const off = (why: Off): Decision => ({ _tag: "Off", ...why });

const decide = ({ definition }: HostPlugin, table: Table): Decision => {
  const unchosen = offByChoice(table, definition.defaultEnabled);
  return unchosen === undefined ? { _tag: "Start" } : off(unchosen);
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
      ...toml.unknownKeys.map((key) => `pico.toml: unknown key ${key}`),
    ],
  };
};
