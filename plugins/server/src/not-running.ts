import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";

export const NotRunningReason = Schema.Union([
  Schema.TaggedStruct("NoServerFile", { file: Schema.String }),
  Schema.TaggedStruct("UnreadableServerFile", { file: Schema.String, code: Schema.String }),
  Schema.TaggedStruct("DamagedServerFile", { file: Schema.String, problem: Schema.String }),
  Schema.TaggedStruct("NothingListens", { port: Schema.Int }),
  Schema.TaggedStruct("TokenRefused", { port: Schema.Int }),
  Schema.TaggedStruct("NoAnswer", { port: Schema.Int, after: Schema.Duration }),
  Schema.TaggedStruct("Other", { port: Schema.Int, detail: Schema.String }),
]);
export type NotRunningReason = typeof NotRunningReason.Type;

const reasonText = (reason: NotRunningReason): string => {
  switch (reason._tag) {
    case "NoServerFile":
      return `pico/server is not running: ${reason.file} does not exist`;
    case "UnreadableServerFile":
      return `cannot reach pico/server: reading ${reason.file} failed with ${reason.code}`;
    case "DamagedServerFile":
      return `cannot reach pico/server: ${reason.file} is damaged (${reason.problem})`;
    case "NothingListens":
      return `pico/server is not running: nothing listens on port ${reason.port} (its server.json is left from a pico that died)`;
    case "TokenRefused":
      return `pico/server is not running: the process on port ${reason.port} refused the token in server.json (another process now holds the port)`;
    case "NoAnswer":
      return `pico/server did not answer within ${Duration.format(reason.after)}: port ${reason.port} took the connection but never answered; it may be frozen`;
    case "Other":
      return `cannot reach pico/server on port ${reason.port}: ${reason.detail}`;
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
