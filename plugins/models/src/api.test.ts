import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import {
  addUsage,
  assistantMessage,
  type CallPart,
  callsOf,
  ModelRef,
  type Reply,
  type ReplyPart,
  textOf,
  ToolCallId,
  ToolName,
  Usage,
} from "@usepico/models/api";

const c1: CallPart = {
  type: "call",
  id: ToolCallId.make("c1"),
  name: ToolName.make("acme_todo_add"),
  input: { title: "Buy ink" },
};

const parts: ReadonlyArray<ReplyPart> = [
  { type: "text", text: "a" },
  { type: "thinking", text: "t" },
  c1,
  { type: "text", text: "b" },
];

const reply: Reply = {
  _tag: "Reply",
  model: { provider: "anthropic", model: "claude-fable-5", effort: "high" },
  content: parts,
  stop: "end",
  usage: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
};

describe("textOf", () => {
  it("joins the text parts with a newline and leaves out thinking and calls", () => {
    expect(textOf(parts)).toBe("a\nb");
  });
});

describe("callsOf", () => {
  it("answers the call parts only", () => {
    expect(callsOf(parts)).toStrictEqual([c1]);
  });
});

describe("assistantMessage", () => {
  it("answers the reply's model, parts and native, and nothing else of it", () => {
    expect(assistantMessage({ ...reply, native: { x: 1 } })).toStrictEqual({
      role: "assistant",
      model: { provider: "anthropic", model: "claude-fable-5", effort: "high" },
      parts,
      native: { x: 1 },
    });
  });

  it("answers no native key for a reply without native", () => {
    expect(assistantMessage(reply)).toStrictEqual({
      role: "assistant",
      model: { provider: "anthropic", model: "claude-fable-5", effort: "high" },
      parts,
    });
  });
});

describe("addUsage", () => {
  it("adds each of the 4 numbers to its own", () => {
    expect(
      addUsage(
        { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
        { input: 10, output: 20, cacheRead: 30, cacheWrite: 40 },
      ),
    ).toStrictEqual({ input: 11, output: 22, cacheRead: 33, cacheWrite: 44 });
  });
});

describe("Usage", () => {
  it("says in its JSON Schema how its 4 numbers count a request's tokens", () => {
    const { description } = Schema.toJsonSchemaDocument(Usage).schema;
    expect(description).toMatch(/input excludes cached tokens/u);
    expect(description).toMatch(/cacheRead counts those read from the provider's cache/u);
    expect(description).toMatch(/cacheWrite those written to it/u);
    expect(description).toMatch(/the three add up to the tokens the request sent/u);
    expect(description).toMatch(/output is the whole output, thinking included/u);
    expect(description).toMatch(/A count the provider did not report is 0/u);
  });
});

describe("ModelRef", () => {
  it("is a named type in a JSON Schema, so that a nullable one is a $ref beside null", () => {
    const { schema, definitions } = Schema.toJsonSchemaDocument(Schema.NullOr(ModelRef));
    expect(schema).toStrictEqual({
      anyOf: [{ $ref: "#/$defs/pico~1models~1ModelRef" }, { type: "null" }],
    });
    expect(definitions["pico/models/ModelRef"]).toMatchObject({
      required: ["provider", "model"],
    });
  });
});
