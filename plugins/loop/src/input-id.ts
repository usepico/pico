import * as Schema from "effect/Schema";

export const InputId = Schema.String.check(
  Schema.isPattern(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u, {
    expected: "a ULID, 26 uppercase Crockford base32 characters starting with 0-7",
  }),
).pipe(Schema.brand("InputId"));
export type InputId = typeof InputId.Type;
