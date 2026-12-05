import * as Schema from "effect/Schema";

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
