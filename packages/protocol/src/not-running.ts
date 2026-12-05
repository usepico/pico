import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";

const NotRunningReason = Schema.Union([
  Schema.TaggedStruct("NoDaemonFile", { file: Schema.String }),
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
      return `there is no ${reason.file}, so the daemon is not running`;
    case "NothingListens":
      return `nothing listens on port ${reason.port}, so the daemon is not running and its daemon.json is left from a daemon that died`;
    case "TokenRefused":
      return `the process on port ${reason.port} refused the token in this home's daemon.json, so the port belongs to another process and this home's daemon is not running`;
    case "NoAnswer":
      return `port ${reason.port} took the connection but sent no answer within ${Duration.format(reason.after)}, so the daemon${reason.pid === undefined ? "" : ` (pid ${reason.pid})`} may be frozen`;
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
