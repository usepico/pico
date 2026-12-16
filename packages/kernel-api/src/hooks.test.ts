import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { Hook, HookFailed } from "@usepico/kernel-api";

describe("Hook.define", () => {
  it("refuses a spec whose onFailure is missing or neither skip nor fail", () => {
    const spec = { description: "A line.", value: Schema.String };
    // @ts-expect-error a missing onFailure is a type error; this pins the runtime check behind it
    expect(() => Hook.define(spec)).toThrow(
      new Error('a hook spec must have onFailure: "skip" or "fail", but this one has no onFailure'),
    );
    // @ts-expect-error an unknown onFailure is a type error; this pins the runtime check behind it
    expect(() => Hook.define({ ...spec, onFailure: "maybe" })).toThrow(
      new Error(
        'a hook spec must have onFailure: "skip" or "fail", but this one has onFailure: "maybe"',
      ),
    );
    expect(Hook.define({ ...spec, onFailure: "skip" }).onFailure).toBe("skip");
    expect(Hook.define({ ...spec, onFailure: "fail" }).onFailure).toBe("fail");
  });
});

describe("HookFailed", () => {
  const decode = Schema.decodeUnknownSync(HookFailed);
  const failed = {
    _tag: "HookFailed",
    hook: "acme/transcript/before-record",
    plugin: "acme/redact",
    message:
      "the hook acme/transcript/before-record failed, because the handler of acme/redact ran longer than 10s",
  };

  it("carries the hook, the plugin whose handler broke, and a message", () => {
    const { _tag, hook, plugin, message } = decode(failed);
    expect({ _tag, hook, plugin, message }).toEqual(failed);
  });

  it("rejects a hook name that is not <scope>/<name>/<key> in lowercase kebab", () => {
    for (const hook of ["before-record", "acme/transcript", "acme/transcript.before-record"])
      expect(() => decode({ ...failed, hook })).toThrow(
        /a hook name, <scope>\/<name>\/<key> in lowercase kebab/,
      );
  });
});
