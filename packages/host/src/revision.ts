import * as Schema from "effect/Schema";
import { canonical } from "./toml-value.ts";

export const Revision = Schema.String.pipe(Schema.brand("Revision"));
export type Revision = typeof Revision.Type;

export const revisionOf = (table: unknown): Revision =>
  Revision.make(Bun.SHA256.hash(canonical(table ?? {}), "hex").slice(0, 16));
