import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { isTable } from "./pico-toml.ts";

interface TomlArray extends ReadonlyArray<TomlValue> {}
interface TomlTable {
  readonly [key: string]: TomlValue;
}
type TomlValue = string | number | boolean | TomlArray | TomlTable;

const inner = Schema.suspend((): Schema.Codec<TomlValue> => TomlValue);

const TomlValue: Schema.Codec<TomlValue> = Schema.Union([
  Schema.String,
  Schema.Finite,
  Schema.Boolean,
  Schema.Array(inner),
  Schema.Record(Schema.String, inner),
]);

export const TomlTable = Schema.Record(Schema.String, TomlValue);

export const canonical = (value: unknown): string => {
  if (Predicate.isDate(value)) return `date(${value.toISOString()})`;
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isTable(value))
    return `{${Object.keys(value)
      .toSorted()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "undefined";
};

const nonFinite = (value: number): string =>
  Number.isNaN(value) ? "nan" : value > 0 ? "inf" : "-inf";

export const jsonOf = (value: unknown): Schema.Json => {
  if (Predicate.isDate(value)) return value.toISOString();
  if (typeof value === "number") return Number.isFinite(value) ? value : nonFinite(value);
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map(jsonOf);
  if (isTable(value))
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, entry]) =>
        entry === undefined ? [] : [[key, jsonOf(entry)]],
      ),
    );
  return String(value);
};

export const restored = (file: unknown, sent: unknown): unknown => {
  if (file !== undefined && canonical(jsonOf(file)) === canonical(sent)) return file;
  if (isTable(file) && isTable(sent))
    return Object.fromEntries(
      Object.entries(sent).map(([key, value]) => [key, restored(file[key], value)]),
    );
  if (Array.isArray(file) && Array.isArray(sent))
    return sent.map((value, index) => restored(file[index], value));
  return sent;
};
