import * as Schema from "effect/Schema";

const kebab = "[a-z0-9]+(?:-[a-z0-9]+)*";

export const Call = Schema.Struct({
  action: Schema.String.check(
    Schema.isPattern(new RegExp(`^${kebab}/${kebab}/${kebab}$`), {
      expected: "an action name, <scope>/<name>/<key> in lowercase kebab",
    }),
  ),
  input: Schema.Record(Schema.String, Schema.Json),
});
export type Call = typeof Call.Type;

export const OnCall = Schema.Struct({ call: Call });
export const OnOpen = Schema.Struct({ open: Call });
export const OnEvent = Schema.Struct({ event: Schema.String });

export const Fetch = Schema.Struct({
  sha256: Schema.String.check(
    Schema.isPattern(/^[0-9a-f]{64}$/, { expected: "a sha256 in lowercase hex" }),
  ),
  fetch: Call,
});
export type Fetch = typeof Fetch.Type;
