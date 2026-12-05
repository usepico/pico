import * as Schema from "effect/Schema";

export const Revision = Schema.String.pipe(Schema.brand("Revision"));
export type Revision = typeof Revision.Type;
