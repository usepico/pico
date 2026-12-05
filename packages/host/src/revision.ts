import { Revision } from "./api/revision.ts";
import { canonical } from "./toml-value.ts";

export const revisionOf = (table: unknown): Revision =>
  Revision.make(Bun.SHA256.hash(canonical(table ?? {}), "hex").slice(0, 16));
