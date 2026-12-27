import type { Control, Json, Scalar } from "./control.ts";

// A row of pico/settings/list, as far as the page reads it.
export interface Row {
  readonly owner: string;
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly schema: Json;
  readonly default: Json;
  readonly value: Json;
  readonly needsRestart: boolean;
  readonly invalid: string | null;
}

export interface Section {
  readonly owner: string;
  readonly rows: ReadonlyArray<Row>;
}

// The rows by the plugin that owns them, plugins in name order and each plugin's rows in the order list gave.
export const sectionsOf = (rows: ReadonlyArray<Row>): ReadonlyArray<Section> => {
  const owners = [...new Set(rows.map((row) => row.owner))].toSorted((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return owners.map((owner) => ({ owner, rows: rows.filter((row) => row.owner === owner) }));
};

// What a search looks in. Values are left out, so that a row never leaves while its value is typed.
export const searchTextOf = (row: Row) => `${row.owner} ${row.title} ${row.description} ${row.key}`;

const none = "none";

const scalarText = (control: Scalar, value: Json): string => {
  if (value === null) return none;
  switch (control.kind) {
    case "flag":
      return value === true ? "on" : "off";
    case "pick":
      return (
        control.options.find((choice) => choice.value === value)?.label ?? JSON.stringify(value)
      );
    case "text":
      return typeof value === "string" ? (value === "" ? "empty" : value) : JSON.stringify(value);
    case "number":
      return typeof value === "number" ? String(value) : JSON.stringify(value);
    case "json":
      return JSON.stringify(value);
  }
};

// A value in a few words, for the old value of a row and for Review.
export const showValue = (control: Control, value: Json): string => {
  if (control.kind === "list")
    return Array.isArray(value) && value.length > 0
      ? value.map((each) => scalarText(control.item, each)).join(", ")
      : none;
  if (control.kind === "dict") {
    const entries =
      typeof value === "object" && value !== null && !Array.isArray(value)
        ? Object.entries(value)
        : [];
    return entries.length > 0
      ? entries.map(([name, each]) => `${name} ${scalarText(control.item, each)}`).join(", ")
      : none;
  }
  return scalarText(control, value);
};
