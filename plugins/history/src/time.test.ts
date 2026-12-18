import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { isoAt, millisOf, Time } from "./time.ts";

const shanghai = DateTime.zoneMakeNamedUnsafe("Asia/Shanghai");
const utc = (iso: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(iso));

describe("since and until", () => {
  it("reads a date or a date-time without an offset in the zone given, and one with an offset as written", () => {
    expect(millisOf("2026-12-18", shanghai)).toBe(utc("2026-12-17T16:00:00Z"));
    expect(millisOf("2026-12-18T09:30", shanghai)).toBe(utc("2026-12-18T01:30:00Z"));
    expect(millisOf("2026-12-18T09:30:15.5", shanghai)).toBe(utc("2026-12-18T01:30:15.500Z"));
    expect(millisOf("2026-12-18T09:30:00Z", shanghai)).toBe(utc("2026-12-18T09:30:00Z"));
    expect(millisOf("2026-12-18T09:30-08:00", shanghai)).toBe(utc("2026-12-18T17:30:00Z"));
    expect(millisOf("2026-12-18T09:30+05:30", shanghai)).toBe(utc("2026-12-18T04:00:00Z"));
  });

  it("refuses a day the month lacks, an hour past 23, an offset without a time, and other formats", () => {
    const valid = Schema.is(Time);
    expect(valid("2026-12-18T23:59:59.999+14:00")).toBe(true);
    for (const input of [
      "2026-02-30",
      "2026-12-18T24:00",
      "2026-12-18Z",
      "18/12/2026",
      "2026-12-18 09:30",
      "yesterday",
    ])
      expect([input, valid(input)]).toEqual([input, false]);
  });

  it("writes a time as ISO 8601 with the zone's offset", () => {
    expect(isoAt(utc("2026-12-18T01:30:00Z"), shanghai)).toBe("2026-12-18T09:30:00.000+08:00");
  });
});
