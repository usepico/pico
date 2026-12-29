const dayMs = 86_400_000;

// A reply's time in a locale and time zone, both the user's when left out. The day is counted in that
// zone, so that a daylight saving change cannot make it 23 or 25 hours long.
export const makeClock = (locale?: string, timeZone?: string) => {
  const zone = { ...(timeZone !== undefined && { timeZone }) };
  const clock = new Intl.DateTimeFormat(locale, { ...zone, hour: "numeric", minute: "2-digit" });
  const monthAndDay = new Intl.DateTimeFormat(locale, {
    ...zone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const withYear = new Intl.DateTimeFormat(locale, {
    ...zone,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const full = new Intl.DateTimeFormat(locale, {
    ...zone,
    dateStyle: "medium",
    timeStyle: "medium",
  });
  const calendar = new Intl.DateTimeFormat("en-US", {
    ...zone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  });

  const timeOfDay = new Intl.DateTimeFormat("en-US", {
    ...zone,
    hourCycle: "h23",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });

  const partsOf = (at: number) => {
    const parts = Object.fromEntries(
      calendar.formatToParts(at).map(({ type, value }) => [type, Number(value)]),
    );
    return { year: parts["year"] ?? 0, month: parts["month"] ?? 1, day: parts["day"] ?? 1 };
  };
  const dayOf = (at: number) => {
    const { year, month, day } = partsOf(at);
    return Date.UTC(year, month - 1, day) / dayMs;
  };

  return {
    dayOf,
    // The time of the day on today's date, `Yesterday <time>` the day before, else the month and day, with
    // the year when it is not this year's.
    when: (at: number, now: number) => {
      const days = dayOf(at) - dayOf(now);
      if (days === 0) return clock.format(at);
      if (days === -1) return `Yesterday ${clock.format(at)}`;
      return (partsOf(at).year === partsOf(now).year ? monthAndDay : withYear).format(at);
    },
    full: (at: number) => full.format(at),
    // Within a minute or two of the end of the day when a daylight saving change falls in it.
    untilNextDay: (at: number) => {
      const parts = Object.fromEntries(
        timeOfDay.formatToParts(at).map(({ type, value }) => [type, Number(value)]),
      );
      const passed =
        ((parts["hour"] ?? 0) * 60 + (parts["minute"] ?? 0)) * 60 + (parts["second"] ?? 0);
      return dayMs - passed * 1000 - (at % 1000);
    },
  };
};

export const userClock = makeClock();
