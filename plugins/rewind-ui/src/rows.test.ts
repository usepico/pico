import { describe, expect, it } from "@effect/vitest";
import type * as Schema from "effect/Schema";
import { ActionName } from "@usepico/kernel-api";
import { type Row, rowTypes } from "@usepico/conversation-ui/api";
import { Seq } from "@usepico/transcript/api";
import { hideRewound } from "@usepico/rewind-ui/testing";

const row = (type: string, seq: number, data: Schema.Json): Row => ({
  key: String(seq),
  type: ActionName.make(type),
  seqs: [Seq.make(seq)],
  data,
});
const seed = (seq: number, kind: string, data: Schema.Json) =>
  row(rowTypes.entry, seq, { kind, key: null, at: 0, data });

const user = (seq: number) => row(rowTypes.user, seq, { text: `m${seq}`, at: 0 });
const reply = (seq: number) => row(rowTypes.assistant, seq, { text: `r${seq}`, at: 0, last: true });
const notice = (seq: number, start?: number) =>
  row(rowTypes.notice, seq, {
    from: "acme/worker",
    text: "done",
    ...(start === undefined ? {} : { start }),
  });
// The conversation goes on after the entry before the message at input.
const rewound = (seq: number, input: number) => seed(seq, "rewind", { after: input - 1 });
const wentTo = (seq: number, after: number) => seed(seq, "rewind", { after });

const keys = (rows: ReadonlyArray<Row>) =>
  rows.map(({ type, key }) => `${type.split("/").at(-1)} ${key}`);

describe("the rows a rewind leaves out", () => {
  const before = [
    user(2),
    reply(3),
    user(5),
    reply(6),
    notice(7, 3),
    notice(8, 6),
    notice(9),
    row(rowTypes.steps, 10, { items: [], openedAt: 0, closedAt: 0 }),
  ];

  it("shows every row when no rewind entry is there, and no rewind entry itself once one is", () => {
    expect(keys(hideRewound(before))).toStrictEqual(keys(before));
    expect(hideRewound([user(2), rewound(4, 2)])).toStrictEqual([]);
  });

  it("drops the rewound message and every row after it up to the rewind entry, and keeps the rows after it", () => {
    const rows = [...before, rewound(11, 5), user(12), reply(13)];
    expect(keys(hideRewound(rows))).toStrictEqual([
      "user 2",
      "assistant 3",
      "notice 7",
      "user 12",
      "assistant 13",
    ]);
  });

  it("keeps a notice whose work started before the rewound message, and drops one that started inside it or has no start", () => {
    const rows = hideRewound([
      user(2),
      user(5),
      notice(6, 3),
      notice(7, 5),
      notice(8),
      rewound(9, 5),
    ]);
    expect(keys(rows)).toStrictEqual(["user 2", "notice 6"]);
  });

  it("shows the rows of the version the conversation went back to, and none of the version it left", () => {
    const rows = hideRewound([
      user(2),
      reply(3),
      user(5),
      reply(6),
      rewound(7, 5),
      user(8),
      reply(9),
      wentTo(10, 6),
      user(11),
    ]);
    expect(keys(rows)).toStrictEqual(["user 2", "assistant 3", "user 5", "assistant 6", "user 11"]);
  });

  it("leaves a row with no seq where it is", () => {
    const bare: Row = { key: "x", type: ActionName.make(rowTypes.steps), seqs: [], data: null };
    expect(hideRewound([user(2), bare, rewound(4, 2)])).toStrictEqual([bare]);
  });

  it("keeps a notice written after the rewind whose work started inside the taken-back part", () => {
    const rows = hideRewound([user(2), user(5), rewound(9, 5), notice(10, 6), notice(11, 2)]);
    expect(keys(rows)).toStrictEqual(["user 2", "notice 10", "notice 11"]);
  });

  describe("a steps row that starts before the rewound message", () => {
    const call = (key: string, seqs: ReadonlyArray<number>, result: Schema.Json) => ({
      key,
      type: rowTypes.toolCall,
      seqs,
      data: { name: "shell", result },
    });
    const steps = (
      seqs: ReadonlyArray<number>,
      items: ReadonlyArray<ReturnType<typeof call>>,
    ): Row => ({
      key: "steps",
      type: ActionName.make(rowTypes.steps),
      seqs: seqs.map((seq) => Seq.make(seq)),
      data: { items, openedAt: 1, closedAt: 2 },
    });

    it("keeps a call whose result came after the message, without the result and its seq", () => {
      const shown = hideRewound([
        user(2),
        steps([3, 6], [call("c", [3, 6], { text: "late" })]),
        user(5),
        rewound(9, 5),
      ]);
      expect(shown[1]).toStrictEqual(steps([3], [call("c", [3], null)]));
    });

    it("drops a step that began after the message and keeps one whose result came before it", () => {
      const shown = hideRewound([
        user(2),
        steps(
          [3, 4, 6, 7],
          [call("a", [3, 4], { text: "early" }), call("b", [6, 7], { text: "late" })],
        ),
        user(5),
        rewound(9, 5),
      ]);
      expect(shown[1]).toStrictEqual(steps([3, 4], [call("a", [3, 4], { text: "early" })]));
    });
  });
});
