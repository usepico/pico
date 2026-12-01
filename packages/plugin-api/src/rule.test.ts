import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { Rule } from "@pico/plugin-api";

const guardToml = String.raw`
[[plugins."pico/guard".rules]]
message = "Open a PR through shipyard instead of running git push."
match = { _tag = "And", rules = [
  { _tag = "Eq", target = "/action", is = "bash" },
  { _tag = "Eq", target = "/root/_tag", is = "Model" },
  { _tag = "Regex", target = "/input/command", regex = "\\bgit\\s+push\\b" },
] }

[[plugins."pico/guard".rules]]
message = "Ask the user to change automations."
match = { _tag = "And", rules = [
  { _tag = "Regex", target = "/action", regex = "^automation_" },
  { _tag = "Eq", target = "/kind", is = "command" },
  { _tag = "Eq", target = "/by/_tag", is = "Model" },
] }
`;

const GuardConfig = Schema.Struct({
  plugins: Schema.Struct({
    "pico/guard": Schema.Struct({
      rules: Schema.Array(Schema.Struct({ match: Rule, message: Schema.String })),
    }),
  }),
});

const decode = Schema.decodeUnknownResult(Rule);
const within = (rule: unknown) => ({
  _tag: "And",
  rules: [{ _tag: "Eq", target: "/action", is: "bash" }, rule],
});

describe("Rule", () => {
  it("decodes the guard rules of design section 10 from pico.toml", () => {
    const config = Schema.decodeUnknownSync(GuardConfig)(Bun.TOML.parse(guardToml));
    expect(config.plugins["pico/guard"].rules.map(({ match }) => match)).toStrictEqual([
      {
        _tag: "And",
        rules: [
          { _tag: "Eq", target: "/action", is: "bash" },
          { _tag: "Eq", target: "/root/_tag", is: "Model" },
          { _tag: "Regex", target: "/input/command", regex: "\\bgit\\s+push\\b" },
        ],
      },
      {
        _tag: "And",
        rules: [
          { _tag: "Regex", target: "/action", regex: "^automation_" },
          { _tag: "Eq", target: "/kind", is: "command" },
          { _tag: "Eq", target: "/by/_tag", is: "Model" },
        ],
      },
    ]);
  });

  it("rejects a regex that does not compile", () => {
    const rule = { _tag: "Regex", target: "/input/command", regex: "\\bgit\\s+push(" };
    expect(Result.isFailure(decode(within(rule)))).toBe(true);
  });

  it("rejects a target that is not a JSON Pointer", () => {
    expect(Result.isFailure(decode(within({ _tag: "Exists", target: "input/command" })))).toBe(
      true,
    );
    expect(Result.isFailure(decode(within({ _tag: "Exists", target: "/input/~2" })))).toBe(true);
  });

  it("rejects an unknown _tag", () => {
    const glob = { _tag: "Glob", target: "/action", pattern: "automation_*" };
    expect(Result.isFailure(decode(within(glob)))).toBe(true);
  });
});
