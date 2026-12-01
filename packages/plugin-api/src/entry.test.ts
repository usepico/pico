import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { Entry } from "@pico/plugin-api";

const model = { provider: "anthropic", model: "claude-sonnet-4.5", effort: "high" };
const usage = { input: 12, output: 240, cacheRead: 18000, cacheWrite: 900 };

const s1: ReadonlyArray<readonly [number, string, unknown]> = [
  [
    1001,
    "input",
    { id: "in_01", from: "pico/chat", text: "The office printer stopped printing. Why?" },
  ],
  [1002, "run-start", {}],
  [
    1003,
    "model-result",
    {
      _tag: "Reply",
      model,
      seen: 1002,
      content: [
        { type: "thinking", text: "Check the print queue first." },
        { type: "call", id: "c1", action: "bash", input: { command: "lpstat -p" } },
      ],
      stop: "end",
      usage,
    },
  ],
  [
    1004,
    "action-result",
    {
      _tag: "Direct",
      call: "c1",
      outcome: {
        _tag: "Success",
        output: {
          exitCode: 0,
          stdout: "printer Office_Laser disabled - unable to connect to printer",
        },
      },
    },
  ],
  [
    1005,
    "model-result",
    {
      _tag: "Reply",
      model,
      seen: 1004,
      content: [{ type: "text", text: "The queue disabled the printer; it cannot connect to it." }],
      stop: "end",
      usage,
    },
  ],
  [1006, "run-end", { _tag: "Done" }],
  [
    1007,
    "input",
    { id: "in_02", from: "pico/chat", text: "Here is its admin page. Please fix it." },
  ],
  [1008, "run-start", {}],
  [
    1009,
    "model-result",
    {
      _tag: "Reply",
      model,
      seen: 1008,
      content: [
        {
          type: "call",
          id: "c2",
          action: "repl",
          input: { code: "await pico.call('read', {path: 'cups.log'})" },
        },
      ],
      stop: "end",
      usage,
    },
  ],
  [
    1010,
    "action-result",
    {
      _tag: "Nested",
      call: "c2/1",
      parent: "c2",
      action: "read",
      input: { path: "cups.log" },
      outcome: { _tag: "Success", output: { text: "connection refused", lines: 1 } },
    },
  ],
  [
    1011,
    "action-result",
    {
      _tag: "Direct",
      call: "c2",
      outcome: { _tag: "Success", output: { stdout: "connection refused" } },
    },
  ],
  [
    1012,
    "model-result",
    {
      _tag: "Error",
      model,
      seen: 1011,
      error: { _tag: "Transient", message: "429 Too Many Requests", after: 2000 },
    },
  ],
  [
    1013,
    "model-result",
    {
      _tag: "Reply",
      model,
      seen: 1012,
      content: [
        { type: "call", id: "c3", action: "bash", input: { command: "cupsenable Office_Laser" } },
      ],
      stop: "end",
      usage,
    },
  ],
  [1014, "resume", {}],
  [
    1015,
    "action-result",
    {
      _tag: "Direct",
      call: "c3",
      outcome: {
        _tag: "Failure",
        code: "interrupted",
        message: "pico restarted while this ran; it may or may not have taken effect",
      },
    },
  ],
  [
    1016,
    "model-result",
    {
      _tag: "Reply",
      model,
      seen: 1015,
      content: [{ type: "text", text: "The printer refuses connections." }],
      stop: "end",
      usage,
    },
  ],
  [1017, "run-end", { _tag: "Done" }],
];

const row = (seq: number, kind: string, data: unknown) => ({
  seq,
  session: "S1",
  at: 1767225600000 + seq,
  kind,
  data,
});

const decode = Schema.decodeUnknownResult(Entry);

describe("Entry", () => {
  it("decodes the 17 entries of S1 in design section 6 and encodes them back to the same JSON", () => {
    const rows = s1.map(([seq, kind, data]) => row(seq, kind, data));
    const entries = rows.map((each) => Schema.decodeUnknownSync(Entry)(each));
    expect(entries.map((entry) => `${entry.seq} ${entry.kind}`)).toStrictEqual(
      rows.map((each) => `${each.seq} ${each.kind}`),
    );
    expect(entries.map((entry) => Schema.encodeSync(Entry)(entry))).toStrictEqual(rows);
  });

  it("rejects an unknown kind", () => {
    expect(Result.isFailure(decode(row(1018, "note", { text: "hello" })))).toBe(true);
  });

  it("rejects a Failure outcome with an unknown code", () => {
    const skipped = {
      _tag: "Direct",
      call: "c4",
      outcome: { _tag: "Failure", code: "skipped", message: "not run" },
    };
    expect(Result.isFailure(decode(row(1018, "action-result", skipped)))).toBe(true);
  });

  it("rejects a Failed run-end without an error", () => {
    expect(Result.isFailure(decode(row(1018, "run-end", { _tag: "Failed" })))).toBe(true);
    expect(
      Result.isSuccess(
        decode(row(1018, "run-end", { _tag: "Failed", error: "no model selected" })),
      ),
    ).toBe(true);
  });
});
