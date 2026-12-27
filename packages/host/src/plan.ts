import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import * as SchemaParser from "effect/SchemaParser";
import type { HostPlugin } from "./host-plugin.ts";
import { messageOf } from "./issue-message.ts";
import { isTable, type PicoToml, type Table } from "./pico-toml.ts";

// Why a plugin is off, and whether that is a problem rather than what pico.toml or the plugin chose.
export interface Off {
  readonly reason: string;
  readonly problem: boolean;
}

export type Decision =
  | { readonly _tag: "Start"; readonly settings: unknown }
  | ({ readonly _tag: "Off" } & Off);

export interface Unloaded extends Off {
  readonly package: string;
}

export interface Plan {
  readonly plugins: ReadonlyArray<{ readonly plugin: HostPlugin; readonly decision: Decision }>;
  readonly unloaded: ReadonlyArray<Unloaded>;
  readonly warnings: ReadonlyArray<string>;
}

const Switch = Schema.Struct({ enabled: Schema.optionalKey(Schema.Boolean) });

const NoSettings = Schema.Struct({});

const strict = { onExcessProperty: "error", errors: "all" } as const;

// Effect decodes an empty Struct as "anything but null or undefined" and ignores onExcessProperty,
// so the host finds the keys an empty struct meets itself.
const keysOfEmptyStructs = (
  ast: SchemaAST.AST,
  input: unknown,
  path: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  if (SchemaAST.isSuspend(ast)) return keysOfEmptyStructs(ast.thunk(), input, path);
  if (!SchemaAST.isObjects(ast) || !isTable(input)) return [];
  if (ast.propertySignatures.length === 0 && ast.indexSignatures.length === 0)
    return Object.keys(input).map((key) => [...path, key].join("."));
  return ast.propertySignatures.flatMap(({ name, type }) =>
    Predicate.isString(name) && Object.hasOwn(input, name)
      ? keysOfEmptyStructs(type, input[name], [...path, name])
      : [],
  );
};

const settingsOf = (
  codec: Schema.Codec<unknown, unknown>,
  table: Table,
): Effect.Effect<unknown, string> =>
  Effect.suspend(() => {
    const excess = keysOfEmptyStructs(SchemaAST.toEncoded(codec.ast), table, []);
    if (excess.length > 0)
      return Effect.fail(excess.map((key) => `${key}: Expected no excess property`).join("; "));
    return SchemaParser.decodeEffect(codec, strict)(table).pipe(Effect.mapError(messageOf));
  }).pipe(
    Effect.catchDefect((defect) =>
      Effect.fail(
        Cause.prettyErrors(Cause.die(defect))
          .map((error) => error.message)
          .join("; "),
      ),
    ),
  );

export const problem = (reason: string): Off => ({ reason, problem: true });

const chosen = (reason: string): Off => ({ reason, problem: false });

// What a table's enabled alone decides, which the host reads before it imports a plugin from disk.
export const switchedOff = (table: Table): Off | undefined => {
  const onOff = SchemaParser.decodeResult(Switch)(table);
  if (Result.isFailure(onOff)) return problem(`bad settings: ${messageOf(onOff.failure)}`);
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

const decide = ({ definition }: HostPlugin, table: Table): Effect.Effect<Decision> => {
  const unchosen = offByChoice(table, definition.defaultEnabled);
  if (unchosen !== undefined) return Effect.succeed(off(unchosen));
  const { enabled: _enabled, ...settings } = table;
  return settingsOf(definition.settings ?? NoSettings, settings).pipe(
    Effect.match({
      onFailure: (message) => off(problem(`bad settings: ${message}`)),
      onSuccess: (decoded): Decision => ({ _tag: "Start", settings: decoded }),
    }),
  );
};

export const planOf = (
  toml: PicoToml,
  plugins: ReadonlyArray<HostPlugin>,
  unloaded: ReadonlyArray<Unloaded> = [],
): Effect.Effect<Plan> =>
  Effect.gen(function* () {
    const packages = new Set([...plugins, ...unloaded].map((plugin) => plugin.package));
    return {
      plugins: yield* Effect.forEach(plugins, (plugin) =>
        Effect.map(decide(plugin, toml.plugins.get(plugin.package) ?? {}), (decision) => ({
          plugin,
          decision,
        })),
      ),
      unloaded,
      warnings: [
        ...[...toml.plugins.keys()]
          .filter((name) => !packages.has(name))
          .map((name) => `[plugins."${name}"] matches no plugin`),
        ...toml.unknownKeys.map((key) => `pico.toml: unknown key ${key}`),
      ],
    };
  });
