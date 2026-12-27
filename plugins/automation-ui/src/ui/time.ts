import * as DateTime from "effect/DateTime";

const pad = (n: number) => String(n).padStart(2, "0");
const dayMs = 86_400_000;

export const second = 1000;
const minute = 60 * second;
export const hour = 60 * minute;

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const zone = DateTime.zoneMakeLocal();

const partsOf = (at: number) => DateTime.toParts(DateTime.makeZonedUnsafe(at, { timeZone: zone }));

const clock = (at: number) => {
  const parts = partsOf(at);
  return `${pad(parts.hour)}:${pad(parts.minute)}`;
};

// The calendar day of a time in the machine's zone as a count of days, which a daylight saving change cannot
// make 23 or 25 hours long.
const dayOf = (at: number) => {
  const { year, month, day } = partsOf(at);
  return DateTime.toEpochMillis(DateTime.makeUnsafe({ year, month, day })) / dayMs;
};

// A time of the day, with the day when it is not today.
export const when = (at: number, now: number) => {
  switch (dayOf(at) - dayOf(now)) {
    case 0:
      return clock(at);
    case -1:
      return `Yesterday ${clock(at)}`;
    case 1:
      return `Tomorrow ${clock(at)}`;
    default: {
      const { year, month, day } = partsOf(at);
      return `${year === partsOf(now).year ? "" : `${year} `}${months[month - 1]} ${day} ${clock(at)}`;
    }
  }
};

// How long until a due time.
export const until = (at: number, now: number) => {
  const left = at - now;
  if (left < minute) return "in <1m";
  if (left < hour) return `in ${Math.floor(left / minute)}m`;
  return dayOf(at) === dayOf(now) ? `at ${clock(at)}` : when(at, now);
};

// A length of time, to the second below an hour and to the minute above it.
export const length = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / second));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (hours > 0) return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
  return minutes > 0 ? `${minutes}m ${total % 60}s` : `${total}s`;
};

// A time in a log: tenths of a second for the first minute.
export const logged = (ms: number) =>
  ms < minute ? `${(Math.max(0, ms) / second).toFixed(1)}s` : length(ms);
