import { describe, expect, it } from "@effect/vitest";
import { InputId, type LoopEntry } from "@usepico/loop/api";
import { PluginName } from "@usepico/kernel-api";
import { Seq } from "@usepico/transcript/api";
import { Version as VersionId } from "@usepico/memory/api";
import { noticeText, type Version } from "@usepico/memory/notice";

const written = (
  id: number,
  key: string,
  anchor: number,
  summary: string,
  body?: string,
): Version => ({
  _tag: "Written",
  id: VersionId.make(id),
  key,
  anchor: Seq.make(anchor),
  summary,
  ...(body === undefined ? {} : { body }),
});

const forgot = (id: number, key: string, anchor: number): Version => ({
  _tag: "Forgot",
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

describe("noticeText", () => {
  it("shows, of the versions anchored at a seq the request holds, each key's highest version unless it is a forget, newest first, each labeled with the run-starts after its anchor and marked when it has a body", () => {
    const versions = [
      written(1, "a", 3, "a one"),
      written(2, "b", 3, "b one", "detail"),
      written(3, "a", 3, "a two"),
      written(4, "c", 5, "c one"),
      forgot(5, "c", 7),
      written(6, "d", 9, "d one"),
      written(7, "e", 12, "e hidden"),
      written(8, "b", 12, "b hidden"),
      written(9, "f", 13, "f one"),
      written(10, "g", 13, "g gone"),
      forgot(11, "g", 13),
    ];
    const request = entries(13, [2, 6, 8]).filter(({ seq }) => seq !== 12);
    expect(noticeText(versions, request)?.split("\n")).toStrictEqual([
      "<memory>",
      "f #9 (this run): f one",
      "d #6 (this run): d one",
      "a #3 (2 runs ago): a two",
      "b #2 (2 runs ago): b one [body]",
      "</memory>",
    ]);
    expect(
      noticeText(
        versions,
        request.filter(({ seq }) => seq !== 7),
      )?.split("\n"),
    ).toContain("c #4 (2 runs ago): c one");
    expect(noticeText([written(1, "a", 3, "a one")], entries(5, [4]))).toBe(
      "<memory>\na #1 (1 run ago): a one\n</memory>",
    );
  });

  it("is undefined when no version is visible", () => {
    expect(noticeText([], entries(3, []))).toBeUndefined();
    expect(noticeText([written(1, "a", 4, "a one")], entries(3, []))).toBeUndefined();
    expect(
      noticeText([written(1, "a", 2, "a"), forgot(2, "a", 3)], entries(3, [])),
    ).toBeUndefined();
  });

  it("keeps the most recently written entries that fit in 8192 bytes of UTF-8 with its tags, and leaves out the older ones", () => {
    // Each line is "k<nnn> #<id> (this run): " then 40 three-byte characters: 120 bytes of summary.
    const summary = "索".repeat(40);
    const line = (n: number) => `k${String(n).padStart(3, "0")} #${n} (this run): ${summary}`;
    const versions = Array.from({ length: 100 }, (_, at) =>
      written(at + 1, `k${String(at + 1).padStart(3, "0")}`, 1, summary),
    );
    // The tags take 18 bytes, k100's line 143 and each of k099 to k010 142, so 56 of them fit.
    const text = noticeText(versions, entries(1, [])) ?? "";
    expect(text.split("\n")).toStrictEqual([
      "<memory>",
      ...Array.from({ length: 57 }, (_, at) => line(100 - at)),
      "</memory>",
    ]);
    expect(encoder.encode(text).length).toBe(8113);
    // "a #1 (this run): " is 17 bytes, so a summary of 8156 makes the notice 8192 bytes.
    const fits = noticeText([written(1, "a", 1, "x".repeat(8156))], entries(1, []));
    expect(fits === undefined ? 0 : encoder.encode(fits).length).toBe(8192);
    expect(noticeText([written(1, "a", 1, "x".repeat(8157))], entries(1, []))).toBeUndefined();
  });
});
