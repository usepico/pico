import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";

const NotRunningReason = Schema.Union([
  Schema.TaggedStruct("NoDaemonFile", { file: Schema.String }),
  Schema.TaggedStruct("UnreadableDaemonFile", { file: Schema.String, code: Schema.String }),
  Schema.TaggedStruct("DamagedDaemonFile", { file: Schema.String, problem: Schema.String }),
  Schema.TaggedStruct("NothingListens", { port: Schema.Int }),
  Schema.TaggedStruct("TokenRefused", { port: Schema.Int }),
  Schema.TaggedStruct("NoAnswer", {
    port: Schema.Int,
    pid: Schema.optionalKey(Schema.Int),
    after: Schema.Duration,
  }),
  Schema.TaggedStruct("Other", { port: Schema.Int, detail: Schema.String }),
]);
export type NotRunningReason = typeof NotRunningReason.Type;

const reasonText = (reason: NotRunningReason): string => {
  switch (reason._tag) {
    case "NoDaemonFile":
      return `the daemon is not running: ${reason.file} does not exist`;
    case "UnreadableDaemonFile":
      return `cannot reach the daemon: reading ${reason.file} failed with ${reason.code}`;
    case "DamagedDaemonFile":
      return `cannot reach the daemon: ${reason.file} is damaged (${reason.problem})`;
    case "NothingListens":
      return `the daemon is not running: nothing listens on port ${reason.port} (its daemon.json is left from a daemon that died)`;
    case "TokenRefused":
      return `the daemon is not running: the process on port ${reason.port} refused this home's token (another process now holds the port)`;
    case "NoAnswer":
      return `the daemon${reason.pid === undefined ? "" : ` (pid ${reason.pid})`} did not answer within ${Duration.format(reason.after)}: port ${reason.port} took the connection but sent nothing; it may be frozen`;
    case "Other":
      return `cannot reach the daemon on port ${reason.port}: ${reason.detail}`;
  }
};

export class NotRunning extends Schema.TaggedError<NotRunning, { readonly brand: unique symbol }>()(
  "NotRunning",
  { reason: NotRunningReason },
) {
  override get message() {
    return reasonText(this.reason);
  }
}
