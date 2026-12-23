import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { InputId, type LoopEntry } from "@usepico/loop/api";
import { PluginName } from "@usepico/kernel-api";
import { Seq } from "@usepico/transcript/api";
import { Version as VersionId } from "@usepico/fold/api";
import { noticeText, shownOf, type Version } from "@usepico/fold/notice";

// Shanghai keeps UTC+8 all year; Vancouver's offset in December 2026 depends on the tz data.
const zone = DateTime.zoneMakeNamedUnsafe("Asia/Shanghai");
const at = Date.parse("2026-12-22T07:40:12.345Z");
const time = "2026-12-22T15:40:12+08:00";

const written = (
  id: number,
  key: string,
  anchor: number,
  summary: string,
  body = false,
  when = at,
): Version => ({
  _tag: "Written",
  id: VersionId.make(id),
  key,
  anchor: Seq.make(anchor),
  at: when,
  summary,
  body,
});

const invalidated = (id: number, key: string, anchor: number): Version => ({
  _tag: "Invalidated",
  id: VersionId.make(id),
  key,
  anchor: Seq.make(anchor),
});

const input = (seq: number): LoopEntry => ({
  seq: Seq.make(seq),
  kind: "input",
  key: InputId.make(`01KDVDNAZ9GMVY4WD7SY5W${String(seq).padStart(4, "0")}`),
  data: { from: PluginName.make("test/ui"), text: "U" },
});

const runStart = (seq: number): LoopEntry => ({ seq: Seq.make(seq), kind: "run-start", data: {} });

// seq 1 an input, then a run-start at each seq in starts and inputs at the others up to last.
const entries = (last: number, starts: ReadonlyArray<number>): ReadonlyArray<LoopEntry> =>
  Array.from({ length: last }, (_, at) =>
    starts.includes(at + 1) ? runStart(at + 1) : input(at + 1),
  );

const encoder = new TextEncoder();

const noticeOf = (
  versions: ReadonlyArray<Version>,
  request: ReadonlyArray<LoopEntry>,
  zone: DateTime.TimeZone,
) => noticeText(shownOf(versions, request), zone);

describe("noticeText", () => {
  it("shows, of the versions anchored at a seq the request holds, each key's highest version unless it is an invalidation, newest first, each labeled with the local time it was written to the second with its UTC offset, and marked when it has a body", () => {
    const versions = [
      written(1, "a", 3, "a one"),
      written(2, "b", 3, "b one", true),
      written(3, "a", 3, "a two"),
      written(4, "c", 5, "c one", false, Date.parse("2026-12-20T01:15:00Z")),
      invalidated(5, "c", 7),
      written(6, "d", 9, "d one"),
      written(7, "e", 12, "e hidden"),
      written(8, "b", 12, "b hidden"),
      written(9, "f", 13, "f one"),
      written(10, "g", 13, "g gone"),
      invalidated(11, "g", 13),
    ];
    const request = entries(13, [2, 6, 8]).filter(({ seq }) => seq !== 12);
    expect(noticeOf(versions, request, zone)?.split("\n")).toStrictEqual([
      "<ledger>",
      `f #9 (${time}): f one`,
      `d #6 (${time}): d one`,
      `a #3 (${time}): a two`,
      `b #2 (${time}): b one [body]`,
      "</ledger>",
    ]);
    expect(
      noticeOf(
        versions,
        request.filter(({ seq }) => seq !== 7),
        zone,
      )?.split("\n"),
    ).toContain("c #4 (2026-12-20T09:15:00+08:00): c one");
    expect(noticeOf([written(1, "a", 3, "a one")], entries(5, [4]), zone)).toBe(
      `<ledger>\na #1 (${time}): a one\n</ledger>`,
    );
  });

  it("is undefined when no version is visible", () => {
    expect(noticeOf([], entries(3, []), zone)).toBeUndefined();
    expect(noticeOf([written(1, "a", 4, "a one")], entries(3, []), zone)).toBeUndefined();
    expect(
      noticeOf([written(1, "a", 2, "a"), invalidated(2, "a", 3)], entries(3, []), zone),
    ).toBeUndefined();
  });

  it("keeps the most recently written entries that fit in 8192 bytes of UTF-8 with its tags, and leaves out the older ones", () => {
    // Each line is "k<nnn> #<id> (2026-12-22T15:40:12+08:00): " then 40 three-byte characters: 120
    // bytes of summary.
    const summary = "索".repeat(40);
    const line = (n: number) => `k${String(n).padStart(3, "0")} #${n} (${time}): ${summary}`;
    const versions = Array.from({ length: 100 }, (_, at) =>
      written(at + 1, `k${String(at + 1).padStart(3, "0")}`, 1, summary),
    );
    // The tags take 18 bytes, k100's line 160 and each of k099 to k050 159, so 50 of them fit.
    const text = noticeOf(versions, entries(1, []), zone) ?? "";
    expect(text.split("\n")).toStrictEqual([
      "<ledger>",
      ...Array.from({ length: 51 }, (_, at) => line(100 - at)),
      "</ledger>",
    ]);
    expect(encoder.encode(text).length).toBe(8128);
    // "a #1 (2026-12-22T15:40:12+08:00): " is 34 bytes, so a summary of 8139 makes the notice 8192
    // bytes.
    const fits = noticeOf([written(1, "a", 1, "x".repeat(8139))], entries(1, []), zone);
    expect(fits === undefined ? 0 : encoder.encode(fits).length).toBe(8192);
    expect(noticeOf([written(1, "a", 1, "x".repeat(8140))], entries(1, []), zone)).toBeUndefined();
  });
});
