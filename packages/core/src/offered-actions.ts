import * as Schema from "effect/Schema";
import type { ActionSpec, AnyAction } from "@pico/plugin-api";

const jsonSchemaOf = (codec: AnyAction["input"]): ActionSpec["input"] => {
  const { schema, definitions } = Schema.toJsonSchemaDocument(codec, {
    onExcessProperty: "error",
  });
  return Object.keys(definitions).length === 0 ? schema : { ...schema, $defs: definitions };
};

export const offeredActions = (actions: Iterable<AnyAction>): ReadonlyArray<ActionSpec> =>
  [...actions]
    .flatMap(({ name, description, input, expose }) =>
      expose === "never" ? [] : [{ name, description, input: jsonSchemaOf(input), expose }],
    )
    .toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
