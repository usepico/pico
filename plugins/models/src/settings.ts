import * as Schema from "effect/Schema";
import { CatalogModelName } from "./model-name.ts";

const missingMain =
  'role main has no model; set main = "<provider>/<model>#<effort>" in [plugins."pico/models".roles]';

export const Settings = Schema.Struct({
  authFile: Schema.optionalKey(Schema.String),
  roles: Schema.StructWithRest(
    Schema.Struct({
      main: CatalogModelName.pipe(Schema.annotateKey({ messageMissingKey: missingMain })),
    }),
    [
      Schema.Record(
        Schema.String.check(Schema.makeFilter((role) => role !== "main")),
        CatalogModelName,
      ),
    ],
  ).pipe(Schema.annotateKey({ messageMissingKey: missingMain })),
});
export type Settings = typeof Settings.Type;
