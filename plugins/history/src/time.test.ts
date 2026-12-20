import { describe, expect, it } from "vitest";
import * as Schema from "effect/Schema";
import { HistoryApi } from "@usepico/history/api";

const accepts = (since: string) =>
  Schema.is(HistoryApi.actions.search.input)({ query: "wren", since });

describe("since and until", () => {
  it("take an ISO 8601 date, or a date-time with or without seconds, a fraction of any length and offset", () => {
    for (const time of [
      "2026-12-18",
      "2026-12-18T09:30",
      "2026-12-18T09:30:15.5",
      "2026-12-18T09:30:00Z",
      "2026-12-18T23:59:59.999+14:00",
      "2026-12-18T09:30-08:00",
      "2000-01-01T00:00:00.000000Z",
      "2026-12-18T09:30:00.123456789-23:59",
    ])
      expect([time, accepts(time)]).toEqual([time, true]);
  });

  it("refuse a day the month lacks, an hour past 23, an offset without a time or past 23:59, and other formats", () => {
    for (const time of [
      "2026-02-30",
      "x2026-12-18",
      "2026-12-18T24:00",
      "2026-12-18Z",
      "18/12/2026",
      "2026-12-18 09:30",
      "yesterday",
      "2026-12-18T09:30+99:99",
      "2026-12-18T09:30+24:00",
      "2026-12-18T09:30-08:60",
    ])
      expect([time, accepts(time)]).toEqual([time, false]);
  });
});
