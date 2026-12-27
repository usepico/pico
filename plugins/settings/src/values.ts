import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import type { PluginName } from "@usepico/kernel-api";
import type { Problem } from "./api.ts";

export interface Declared {
  readonly owner: PluginName;
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly schema: Schema.Codec<unknown, Schema.Json>;
  readonly jsonSchema: Schema.Json;
  readonly default: Schema.Json;
  readonly restart: boolean;
}

const formatted = SchemaIssue.makeFormatterStandardSchemaV1();

const pathOf = (path: ReadonlyArray<PropertyKey>): Problem["path"] =>
  path.map((part) => (typeof part === "string" || typeof part === "number" ? part : String(part)));

const sorted = (value: Schema.Json): Schema.Json =>
  Array.isArray(value)
    ? value.map(sorted)
    : typeof value === "object" && value !== null
      ? Object.fromEntries(
          Object.entries(value)
            .toSorted(([a], [b]) => (a < b ? -1 : 1))
            .map(([key, each]) => [key, sorted(each)]),
        )
      : value;

// Json with the keys of every object in order, so that two values that mean the same compare equal.
const jsonText = Schema.fromJsonString(Schema.Json);

export const textOf = Schema.encodeSync(jsonText);

export const canonical = (value: Schema.Json): string => textOf(sorted(value));

const strict = { onExcessProperty: "error", errors: "all" } as const;

// What a value is wrong with, or undefined when the schema takes it. A property the schema does not
// name is wrong, and every wrong place is listed. A schema that throws or needs async work is one wrong place
// of its own key, so that it cannot fail the other plugins' reads.
export const issuesOf = (
  schema: Schema.Codec<unknown, Schema.Json>,
  value: unknown,
): ReadonlyArray<Omit<Problem, "key">> | undefined => {
  try {
    const decoded = Schema.decodeUnknownResult(schema, strict)(value);
    if (Result.isSuccess(decoded)) return undefined;
    return formatted(decoded.failure.issue).issues.map(({ path = [], message }) => ({
      path: pathOf(path.map((part) => (typeof part === "object" ? part.key : part))),
      message,
    }));
  } catch (error) {
    return [
      { path: [], message: `the value could not be checked against its schema: ${String(error)}` },
    ];
  }
};

export interface Read {
  readonly value: Schema.Json;
  readonly invalid: string | null;
}

// The value a stored text stands for. Text that is not Json, or that the schema no longer takes, gives the default.
export const read = (declared: Declared, stored: string | undefined): Read => {
  if (stored === undefined) return { value: declared.default, invalid: null };
  const parsed = Schema.decodeResult(jsonText)(stored);
  const issues = Result.isFailure(parsed) ? undefined : issuesOf(declared.schema, parsed.success);
  if (Result.isSuccess(parsed) && issues === undefined)
    return { value: parsed.success, invalid: null };
  const why =
    issues === undefined
      ? "the stored value is not Json"
      : issues
          .map(({ path, message }) =>
            path.length === 0 ? message : `${path.join(".")}: ${message}`,
          )
          .join("; ");
  return { value: declared.default, invalid: why };
};

// The Json to store for a value that passed the schema, as the schema writes it back, so that values
// that mean the same are stored the same.
export const normalized = (
  schema: Schema.Codec<unknown, Schema.Json>,
  value: Schema.Json,
): Schema.Json => {
  const decoded = Schema.decodeSync(schema)(value);
  return Schema.encodeUnknownSync(schema)(decoded);
};
