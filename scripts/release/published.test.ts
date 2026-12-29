import { join } from "node:path";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vitest";
import { publishedVersion, publishedVersionPattern } from "./published.ts";

describe("publishedVersion", () => {
  it("is YYYY.MMDD.N with the UTC date and no leading zeros, and N counts from 0 on each UTC day", () => {
    expect(publishedVersion(DateTime.makeUnsafe("2026-12-29T12:00:00Z"), [])).toBe("2026.1229.0");
    expect(publishedVersion(DateTime.makeUnsafe("2027-01-12T00:00:00Z"), [])).toBe("2027.112.0");
    expect(publishedVersion(DateTime.makeUnsafe("2027-01-01T00:00:00Z"), [])).toBe("2027.101.0");
    expect(publishedVersion(DateTime.makeUnsafe("2026-12-29T17:00:00-08:00"), [])).toBe(
      "2026.1230.0",
    );
    expect(publishedVersion(DateTime.makeUnsafe("2026-12-29T23:59:59.999Z"), [])).toBe(
      "2026.1229.0",
    );
    const vancouver = DateTime.makeZonedUnsafe("2026-12-29T17:00:00-08:00", {
      timeZone: "America/Vancouver",
    });
    expect(DateTime.toParts(vancouver).day).toBe(29);
    expect(publishedVersion(vancouver, [])).toBe("2026.1230.0");
  });

  it("is one past the highest N tagged that day, never refilling a gap, and ignores other days and other tags", () => {
    const now = DateTime.makeUnsafe("2026-12-29T12:00:00Z");
    expect(publishedVersion(now, ["2026.1229.0", "2026.1229.1"])).toBe("2026.1229.2");
    expect(publishedVersion(now, ["2026.1229.0", "2026.1229.4"])).toBe("2026.1229.5");
    expect(publishedVersion(now, ["2026.1229.9", "2026.1229.10"])).toBe("2026.1229.11");
    expect(
      publishedVersion(now, [
        "2026.1228.7",
        "2026.229.3",
        "2025.1229.3",
        "v2026.1229.3",
        "2026.1229.x",
        "2026.1229.03",
        "nightly",
        "",
      ]),
    ).toBe("2026.1229.0");
    expect(
      publishedVersion(DateTime.makeUnsafe("2027-01-12T00:00:00Z"), ["2026.1229.0", "2027.112.0"]),
    ).toBe("2027.112.1");
  });
});

describe("publishedVersionPattern", () => {
  it("matches dates without leading zeros and refuses a commit name and a leading zero", () => {
    expect(publishedVersionPattern.test("2026.1229.0")).toBe(true);
    expect(publishedVersionPattern.test("2027.112.13")).toBe(true);
    expect(publishedVersionPattern.test("2027.0112.0")).toBe(false);
    expect(publishedVersionPattern.test("2027.112.01")).toBe(false);
    expect(publishedVersionPattern.test("f28009b90c7f")).toBe(false);
    expect(publishedVersionPattern.test("2026.1229.0-dirty-abc")).toBe(false);
  });
});

describe("release-version.ts", () => {
  it("prints the version after the highest N among the tags on standard input, for today's UTC date", () => {
    const today = DateTime.toPartsUtc(DateTime.nowUnsafe());
    const day = `${today.year}.${today.month * 100 + today.day}`;
    const run = Bun.spawnSync(["bun", join(import.meta.dirname, "..", "release-version.ts")], {
      stdin: Buffer.from(`${day}.0\n${day}.3\n2020.101.9\nnightly\n`),
    });
    expect(run.exitCode).toBe(0);
    expect(run.stdout.toString()).toBe(`${day}.4\n`);
  });
});
