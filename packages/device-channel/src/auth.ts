import * as Schema from "effect/Schema";

export const AuthFrame = Schema.Union([
  Schema.TaggedStruct("Pair", { secret: Schema.String, deviceName: Schema.String }),
  Schema.TaggedStruct("Resume", { deviceId: Schema.String, token: Schema.String }),
]);
export type AuthFrame = typeof AuthFrame.Type;

export const RejectReason = Schema.Literals(["expired", "unknown", "revoked"]);
export type RejectReason = typeof RejectReason.Type;

const Admission = Schema.Union([
  Schema.TaggedStruct("Paired", {
    deviceId: Schema.String,
    token: Schema.String,
    hostName: Schema.String,
  }),
  Schema.TaggedStruct("Accepted", {}),
]);
export type Admission = typeof Admission.Type;

export const AuthReply = Schema.Union([
  Admission,
  Schema.TaggedStruct("Rejected", { reason: RejectReason }),
]);
export type AuthReply = typeof AuthReply.Type;
