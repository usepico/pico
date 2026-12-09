import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { Decision, KernelApi } from "@pico/kernel-api";

describe("Decision", () => {
  it("continues with the input the handler passes on", () => {
    expect(Decision.continue({ command: "ls" })).toEqual({
      _tag: "Continue",
      input: { command: "ls" },
    });
  });

  it("blocks with the handler's message", () => {
    expect(Decision.block("rm is not allowed here")).toEqual({
      _tag: "Block",
      message: "rm is not allowed here",
    });
  });
});

describe("pico/kernel/action-call", () => {
  const decode = Schema.decodeUnknownSync(KernelApi.hooks["action-call"].value);
  const call = {
    id: "r7/1",
    action: "pico/shell/bash",
    by: "pico/repl",
    chain: [{ id: "r7", action: "pico/repl/run", by: "pico/loop" }],
  };

  it("carries the call and a decision that continues or blocks", () => {
    const blocked = { call, decision: { _tag: "Block", message: "rm is not allowed here" } };
    const continued = { call, decision: { _tag: "Continue", input: { command: "ls" } } };
    expect(decode(blocked)).toEqual(blocked);
    expect(decode(continued)).toEqual(continued);
  });

  it("rejects an action name that is not <scope>/<name>/<key> in lowercase kebab", () => {
    const names = ["todo_add", "todo.add", "acme/todo_add", "acme/todo", "acme/todo/add/now"];
    for (const action of names) {
      expect(() => decode({ call: { ...call, action }, decision: Decision.block("no") })).toThrow(
        /<scope>\/<name>\/<key> in lowercase kebab/,
      );
      expect(() =>
        decode({
          call: { ...call, chain: [{ id: "r7", action, by: "pico/loop" }] },
          decision: Decision.block("no"),
        }),
      ).toThrow(/<scope>\/<name>\/<key> in lowercase kebab/);
    }
  });

  it("takes a plugin name as the caller, not an implementation id", () => {
    const by = "acme/transcript";
    const continued = { call: { ...call, by }, decision: Decision.block("no") };
    expect(decode(continued)).toEqual(continued);
    const chained = {
      call: { ...call, chain: [{ id: "r7", action: "pico/repl/run", by }] },
      decision: Decision.block("no"),
    };
    expect(decode(chained)).toEqual(chained);
    const id = "@acme/transcript-pg";
    expect(() => decode({ call: { ...call, by: id }, decision: Decision.block("no") })).toThrow(
      /a plugin name, <scope>\/<name> in lowercase kebab/,
    );
    expect(() =>
      decode({
        call: { ...call, chain: [{ id: "r7", action: "pico/repl/run", by: id }] },
        decision: Decision.block("no"),
      }),
    ).toThrow(/a plugin name, <scope>\/<name> in lowercase kebab/);
  });

  it("rejects a decision that neither continues nor blocks, and a call with no chain", () => {
    expect(() => decode({ call, decision: { _tag: "Allow" } })).toThrow();
    expect(() =>
      decode({ call: { ...call, chain: undefined }, decision: Decision.block("no") }),
    ).toThrow();
  });
});
