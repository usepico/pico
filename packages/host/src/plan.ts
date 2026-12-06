import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Formatter from "effect/Formatter";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { PluginId } from "@pico/plugin-api";
import type { HostOffReason } from "./api/plugin-report.ts";
import type { Definition } from "./definition.ts";
import type { Found, Source } from "./found-plugin.ts";
import { isTable } from "./api/pico-toml.ts";
import type { Clashes } from "./plugin-conflict.ts";

export type Planned =
  | {
      readonly _tag: "Start";
      readonly source: Source;
      readonly definition: Definition;
      readonly settings: unknown;
    }
  | {
      readonly _tag: "Off";
      readonly source: Source;
      readonly id?: PluginId;
      readonly reason: HostOffReason;
    };

const Switch = Schema.Struct({ enabled: Schema.optionalKey(Schema.Boolean) });

const strict = { onExcessProperty: "error", errors: "all" } as const;

const messageOf = (cause: Cause.Cause<unknown>) =>
  Cause.prettyErrors(cause)
    .map((error) => error.message)
    .join("; ");

export const decoded = (
  schema: Definition["settings"],
  settings: Readonly<Record<string, unknown>>,
): Effect.Effect<Result.Result<unknown, string>> => {
  if (schema !== undefined)
    return Effect.map(Effect.exit(Schema.decodeEffect(schema, strict)(settings)), (exit) =>
      Exit.isSuccess(exit) ? Result.succeed(exit.value) : Result.fail(messageOf(exit.cause)),
    );
  const keys = Object.keys(settings);
  return Effect.succeed(
    keys.length === 0
      ? Result.succeed({})
      : Result.fail(`it takes no settings, and its table sets ${keys.join(", ")}`),
  );
};

const settled = (
  source: Source,
  definition: Definition,
  table: unknown,
): Effect.Effect<Planned> => {
  const off = (reason: HostOffReason): Effect.Effect<Planned> =>
    Effect.succeed({ _tag: "Off", source, id: definition.api.id, reason });
  const bad = (message: string) => off({ _tag: "BadSettings", message });
  if (table !== undefined && !isTable(table))
    return bad(
      `[plugins."${definition.api.id}"] must be a table, but it is ${Formatter.format(table)}`,
    );
  const settings = Object.fromEntries(
    Object.entries(table ?? {}).filter(([key]) => key !== "enabled"),
  );
  return Effect.gen(function* () {
    const onOff = yield* Effect.exit(Schema.decodeEffect(Switch)(table ?? {}));
    if (Exit.isFailure(onOff)) return yield* bad(messageOf(onOff.cause));
    const { enabled } = onOff.value;
    if (!(enabled ?? definition.defaultEnabled))
      return yield* off({ _tag: "Disabled", by: enabled === false ? "Config" : "Default" });
    const result = yield* decoded(definition.settings, settings);
    if (Result.isFailure(result)) return yield* bad(result.failure);
    return { _tag: "Start", source, definition, settings: result.success };
  });
};

const lost = (clashes: Clashes, source: Source, id: PluginId): Planned | undefined => {
  const reason = source._tag === "Directory" ? clashes.get(source.dir) : undefined;
  return reason === undefined ? undefined : { _tag: "Off", source, id, reason };
};

export const planOf = (
  found: Found,
  tables: ReadonlyMap<string, unknown>,
  duplicates: Clashes,
): Effect.Effect<Planned> => {
  if (found._tag !== "Loaded")
    return Effect.succeed({
      _tag: "Off",
      source: found.source,
      ...(found.id === undefined ? {} : { id: found.id }),
      reason: { _tag: "Broken", message: found.message },
    });
  const { source, definition } = found;
  const duplicate = lost(duplicates, source, definition.api.id);
  return duplicate === undefined
    ? settled(source, definition, tables.get(definition.api.id))
    : Effect.succeed(duplicate);
};

export const unshared = (plan: Planned, shared: Clashes): Planned =>
  plan._tag === "Start" ? (lost(shared, plan.source, plan.definition.api.id) ?? plan) : plan;
