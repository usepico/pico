// Compiled by `bun run typecheck` and never run.
import type * as Schema from "effect/Schema";
import { ViewOp } from "@usepico/ui-api";

// Mirrors JsonCodec in packages/kernel-api/src/action.ts, which ui-api may not import.
type JsonCodec = Schema.Codec<unknown, Schema.Json>;

export const actionOutput: JsonCodec = ViewOp;
