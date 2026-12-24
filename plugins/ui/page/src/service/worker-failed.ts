import * as Schema from "effect/Schema";

// What the database worker posts when it cannot open the database. SqliteClient waits for the
// worker's ready message with no timeout and ignores messages it does not know.
export const WorkerFailed = Schema.Tuple([Schema.Literal("failed"), Schema.String]);
