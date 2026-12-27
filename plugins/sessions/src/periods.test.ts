import { describe, expect, it } from "@effect/vitest";
import type { RunEnd } from "@usepico/loop/api";
import { Seq } from "@usepico/transcript/api";
import { type Mark, periods as periodsOf } from "@usepico/sessions/periods";

const start = (seq: number): Mark => ({ seq: Seq.make(seq), kind: "run-start" });
const said = (seq: number, text: string): Mark => ({ seq: Seq.make(seq), kind: "reply", text });
const end = (seq: number, runEnd: RunEnd = { _tag: "Done" }): Mark => ({
  seq: Seq.make(seq),
  kind: "run-end",
  end: runEnd,
});

const done: RunEnd = { _tag: "Done" };

const periods = (marks: ReadonlyArray<Mark>) => {
  const { ended: _, ...rest } = periodsOf(marks);
  return rest;
};

describe("periods", () => {
  it("keeps a run-end written right before a run-start busy, so both runs close one period", () => {
    const marks = [
      start(2),
      said(10, "Fixed 3 lint errors in a.ts, b.ts, c.ts"),
      end(11),
      start(12),
      said(18, "Done, src/generated is now skipped."),
      end(19),
    ];
    expect(periods(marks)).toStrictEqual({
      closed: [
        {
          runs: [
            { seq: 11, end: done, reply: "Fixed 3 lint errors in a.ts, b.ts, c.ts" },
            { seq: 19, end: done, reply: "Done, src/generated is now skipped." },
          ],
          end: done,
          settled: 19,
        },
      ],
      open: false,
    });
    expect(periods(marks.filter(({ seq }) => seq > 19))).toStrictEqual({ closed: [], open: false });
  });

  it("closes a period at a run-end whose next run starts later, and leaves the next one open", () => {
    const marks = [start(2), said(6, "Tests are running as job S1."), end(7), start(9)];
    expect(periods(marks)).toStrictEqual({
      closed: [
        {
          runs: [{ seq: 7, end: done, reply: "Tests are running as job S1." }],
          end: done,
          settled: 7,
        },
      ],
      open: true,
    });
    expect(
      periods([...marks, said(12, "2 tests fail: a.test.ts, b.test.ts"), end(13)].slice(3)),
    ).toStrictEqual({
      closed: [
        {
          runs: [{ seq: 13, end: done, reply: "2 tests fail: a.test.ts, b.test.ts" }],
          end: done,
          settled: 13,
        },
      ],
      open: false,
    });
  });

  it("keeps the last reply of each run, none for a run without one, and each run's end", () => {
    const failed: RunEnd = { _tag: "Failed", error: "overloaded" };
    const interrupted: RunEnd = { _tag: "Interrupted" };
    expect(
      periods([
        start(1),
        said(3, "first"),
        said(5, "second"),
        end(6, interrupted),
        start(8),
        end(9, failed),
        start(11),
        end(12, failed),
        start(13),
        said(14, "recovered"),
        end(15),
      ]),
    ).toStrictEqual({
      closed: [
        { runs: [{ seq: 6, end: interrupted, reply: "second" }], end: interrupted, settled: 6 },
        { runs: [{ seq: 9, end: failed, reply: undefined }], end: failed, settled: 9 },
        {
          runs: [
            { seq: 12, end: failed, reply: undefined },
            { seq: 15, end: done, reply: "recovered" },
          ],
          end: done,
          settled: 15,
        },
      ],
      open: false,
    });
  });

  it("lists every run that ended, also those of a period still followed by an open run", () => {
    const failed: RunEnd = { _tag: "Failed", error: "overloaded" };
    expect(
      periodsOf([
        start(1),
        said(2, "asking"),
        end(3, failed),
        start(4),
        said(5, "noted"),
        end(6),
        start(8),
      ]).ended,
    ).toStrictEqual([
      { seq: 3, end: failed, reply: "asking" },
      { seq: 6, end: done, reply: "noted" },
    ]);
  });
});
