import { describe, expect, it } from "@effect/vitest";
import type { HostRow } from "../../page/api.ts";
import type { CountsView, Line } from "@usepico/ui-mobile/counts-api";
import { badgeText, lookOf, needsYou, sinceText, waitingText } from "@usepico/ui-mobile/say";

// The phone is in UTC in these tests, so 20:00 on 31 December 2026 is a Thursday.
const NOW = Date.UTC(2026, 11, 31, 20, 0);
const gb = { locale: "en-GB", hour12: false, timeZone: "UTC" };
const us = { locale: "en-US", hour12: true, timeZone: "UTC" };
const host = (name: string, paired = true): HostRow => ({
  hostId: name,
  name,
  hostName: name,
  paired,
  relays: [],
});
const row = (session: string, minutes: number) => ({
  session,
  since: NOW - minutes * 60_000,
  about: null,
});
const connected = (waiting: ReadonlyArray<ReturnType<typeof row>>, running = 0): Line => ({
  _tag: "Connected",
  attention: { running, waiting },
});

describe("the words of the bar and the sheet", () => {
  it("writes 99+ above 99", () => {
    expect([0, 1, 99, 100, 5000].map(badgeText)).toStrictEqual(["0", "1", "99", "99+", "99+"]);
  });

  it("writes the time a connection ended in the phone's locale and hour setting, the weekday for another day, and the date after a week", () => {
    const at = Date.UTC(2026, 11, 31, 18, 40);
    expect(sinceText(at, NOW, gb)).toBe("18:40");
    expect(sinceText(at, NOW, us)).toBe("6:40 PM");
    expect(sinceText(Date.UTC(2026, 11, 27, 18, 40), NOW, gb)).toBe("Sunday");
    expect(sinceText(Date.UTC(2026, 11, 20, 18, 40), NOW, gb)).toBe("20 Dec");
  });

  it("writes how long a session waits, and never a negative time", () => {
    expect(
      [0, 59, 60, 125, 3600, 7300, 90_000].map((s) => waitingText(NOW - s * 1000, NOW)),
    ).toStrictEqual([
      "waiting less than 1 min",
      "waiting less than 1 min",
      "waiting 1 min",
      "waiting 2 min",
      "waiting 1 h",
      "waiting 2 h",
      "waiting 1 d",
    ]);
    expect(waitingText(NOW + 5000, NOW)).toBe("waiting less than 1 min");
  });

  it("says each state in its words, with the icon that goes with it", () => {
    const look = (line: Line | undefined, paired = true) =>
      lookOf(host("a", paired), line, NOW, gb);
    expect(look(undefined)).toMatchObject({ mark: "idle", full: "Connecting…" });
    expect(look({ _tag: "Connecting" })).toMatchObject({ mark: "idle", short: "Connecting…" });
    expect(look({ _tag: "Connected", attention: null })).toMatchObject({
      mark: "idle",
      full: "Connected",
      hot: false,
    });
    expect(look(connected([]))).toMatchObject({ mark: "idle", full: "Nothing running" });
    expect(look(connected([], 2))).toMatchObject({ mark: "running", full: "2 running" });
    expect(look(connected([row("s", 1)]))).toMatchObject({ full: "1 needs you", hot: true });
    expect(look(connected([row("s", 1), row("t", 2)], 1))).toMatchObject({
      mark: "running",
      full: "2 need you, 1 running",
      short: "2 need you",
      hot: true,
    });
    expect(look({ _tag: "Offline", since: NOW - 80 * 60_000 })).toMatchObject({
      mark: "offline",
      full: "Offline since 18:40",
    });
    expect(look({ _tag: "Offline", since: null })).toMatchObject({
      mark: "offline",
      full: "Offline",
    });
    expect(look({ _tag: "Refused" })).toMatchObject({ mark: "offline", full: "No longer paired" });
    expect(look(connected([row("s", 1)]), false)).toMatchObject({
      mark: "offline",
      full: "No longer paired",
    });
  });

  it("lists the waiting sessions of the other hosts, the oldest first, and counts an offline host, a refused one and the shown one nowhere", () => {
    const hosts = ["Harbor", "gpu-box", "lab", "nest", "cove"].map((name) => host(name));
    const view: CountsView = {
      now: NOW,
      clock: gb,
      lines: {
        Harbor: connected([row("own", 30)]),
        "gpu-box": connected([row("g1", 5), row("g2", 1)]),
        lab: connected([row("l1", 3)]),
        nest: { _tag: "Offline", since: NOW - 1000 },
        cove: { _tag: "Refused" },
      },
    };
    expect(needsYou(view, hosts, "Harbor").map(({ session }) => session)).toStrictEqual([
      "g1",
      "l1",
      "g2",
    ]);
  });
});
