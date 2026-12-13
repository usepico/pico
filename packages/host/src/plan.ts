import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaParser from "effect/SchemaParser";
import type { HostPlugin } from "./host-plugin.ts";
import type { PicoToml, Table } from "./pico-toml.ts";

export type Decision =
  | { readonly _tag: "Start"; readonly settings: unknown }
  | { readonly _tag: "Off"; readonly reason: string };

export interface Plan {
  readonly plugins: ReadonlyArray<{ readonly plugin: HostPlugin; readonly decision: Decision }>;
  readonly warnings: ReadonlyArray<string>;
}

const Switch = Schema.Struct({ enabled: Schema.optionalKey(Schema.Boolean) });

const formatter = SchemaIssue.makeFormatterStandardSchemaV1();

const messageOf = (issue: SchemaIssue.Issue): string =>
  formatter(issue)
    .issues.map(({ path, message }) =>
      path === undefined || path.length === 0
        ? message
        : `${path.map(String).join(".")}: ${message}`,
    )
    .join("; ");

const settingsOf = (
  codec: HostPlugin["definition"]["settings"],
  table: Table,
): Result.Result<unknown, string> => {
  if (codec !== undefined)
    return Result.mapError(
      SchemaParser.decodeUnknownResult(codec, { onExcessProperty: "error", errors: "all" })(table),
      messageOf,
    );
  const keys = Object.keys(table);
  return keys.length === 0
    ? Result.succeed({})
    : Result.fail(`it takes no settings, and its table sets ${keys.join(", ")}`);
};

const decide = ({ definition }: HostPlugin, table: Table): Decision => {
  const off = (reason: string): Decision => ({ _tag: "Off", reason });
  const onOff = SchemaParser.decodeUnknownResult(Switch)(table);
  if (Result.isFailure(onOff)) return off(`bad settings: ${messageOf(onOff.failure)}`);
  const { enabled } = onOff.success;
  if (enabled === false) return off("disabled in pico.toml");
  if (enabled === undefined && !definition.defaultEnabled) return off("off by default");
  const { enabled: _, ...settings } = table;
  const decoded = settingsOf(definition.settings, settings);
  return Result.isFailure(decoded)
    ? off(`bad settings: ${decoded.failure}`)
    : { _tag: "Start", settings: decoded.success };
};

export const planOf = (toml: PicoToml, plugins: ReadonlyArray<HostPlugin>): Plan => {
  const packages = new Set(plugins.map((plugin) => plugin.package));
  return {
    plugins: plugins.map((plugin) => ({
      plugin,
      decision: decide(plugin, toml.plugins.get(plugin.package) ?? {}),
    })),
    warnings: [
      ...[...toml.plugins.keys()]
        .filter((name) => !packages.has(name))
        .map((name) => `[plugins."${name}"] matches no plugin`),
      ...toml.unknownKeys.map((key) => `pico.toml: unknown key ${key}`),
    ],
  };
};
