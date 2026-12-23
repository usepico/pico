import * as Schema from "effect/Schema";
import type { CatalogEntry } from "@usepico/kernel-api";
import type { Registered } from "./action-table.ts";

const inputSchema = (input: Registered["action"]["input"]) => {
  const { schema, definitions } = Schema.toJsonSchemaDocument(input, { onExcessProperty: "error" });
  return Object.keys(definitions).length === 0 ? schema : { ...schema, $defs: definitions };
};

export const catalogOf = (actions: Iterable<Registered>): ReadonlyArray<CatalogEntry> =>
  [...actions]
    .map(({ action }) => ({
      name: action.name,
      plugin: action.plugin,
      kind: action.kind,
      description: action.description,
      input: inputSchema(action.input),
      stream: action.stream,
    }))
    .toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
