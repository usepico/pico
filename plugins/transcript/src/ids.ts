import * as Schema from "effect/Schema";

const isUlid = Schema.isPattern(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u, {
  expected: "a ULID, 26 uppercase Crockford base32 characters starting with 0-7",
});

export const SessionId = Schema.String.check(isUlid).pipe(Schema.brand("SessionId"));
export type SessionId = typeof SessionId.Type;

export const InputId = Schema.String.check(isUlid).pipe(Schema.brand("InputId"));
export type InputId = typeof InputId.Type;

export const Seq = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand("Seq"));
export type Seq = typeof Seq.Type;
