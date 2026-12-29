import { describe, expect, it } from "@effect/vitest";
import { makeClock } from "@usepico/conversation-ui/clock";

const vancouver = makeClock("en-US", "America/Vancouver");
const at = (iso: string) => Date.parse(iso);

describe("a reply's time", () => {
  const now = at("2025-03-04T20:30:00-08:00");

  it("is the time of the day today, with `Yesterday` the day before, and the date before that", () => {
    expect(vancouver.when(at("2025-03-04T09:05:00-08:00"), now)).toBe("9:05 AM");
    expect(vancouver.when(at("2025-03-03T23:59:00-08:00"), now)).toBe("Yesterday 11:59 PM");
    expect(vancouver.when(at("2025-03-02T15:41:00-08:00"), now)).toMatch(/^Mar 2\D.*3:41 PM$/);
  });

  it("adds the year when it is not this year's", () => {
    expect(vancouver.when(at("2024-12-31T15:41:00-08:00"), now)).toMatch(
      /^Dec 31, 2024\D.*3:41 PM$/,
    );
  });

  it("counts the day in the time zone, not in UTC", () => {
    const afternoon = at("2025-03-04T15:00:00-08:00");
    expect(vancouver.when(afternoon, now)).toBe("3:00 PM");
    expect(makeClock("en-US", "UTC").when(afternoon, now)).toBe("Yesterday 11:00 PM");
  });

  it("keeps Yesterday across a daylight saving change that makes the day 23 hours long", () => {
    const afterSpringForward = at("2025-03-09T12:00:00-07:00");
    expect(vancouver.when(at("2025-03-08T12:00:00-08:00"), afterSpringForward)).toBe(
      "Yesterday 12:00 PM",
    );
  });

  it("writes the time in the locale", () => {
    expect(
      makeClock("de-DE", "Europe/Berlin").when(
        at("2025-03-04T15:41:00+01:00"),
        at("2025-03-04T20:00:00+01:00"),
      ),
    ).toBe("15:41");
  });

  it("gives the full date and time with seconds", () => {
    expect(vancouver.full(at("2025-03-04T15:41:07-08:00"))).toBe(
      "Tuesday, March 4, 2025 at 3:41:07 PM",
    );
  });
});

describe("the time left in the day", () => {
  it("counts to local midnight", () => {
    expect(vancouver.untilNextDay(at("2025-03-04T23:59:30-08:00") + 250)).toBe(29_750);
    expect(vancouver.untilNextDay(at("2025-03-04T00:00:00-08:00"))).toBe(86_400_000);
  });
});
