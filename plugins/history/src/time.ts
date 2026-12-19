import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const pattern =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/u;

const utc = DateTime.zoneMakeOffset(0);

const offsetOf = (offset: string) => {
  if (offset === "Z") return utc;
  const sign = offset.startsWith("-") ? -1 : 1;
  const [hours = 0, minutes = 0] = offset.slice(1).split(":").map(Number);
  return DateTime.zoneMakeOffset(sign * (hours * 60 + minutes) * 60_000);
};

const partsOf = (input: string) => {
  const match = pattern.exec(input);
  if (match === null) return undefined;
  const [, year, month, day, hour, minute, second, fraction, offset] = match;
  const parts = {
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour: Number(hour ?? 0),
    minute: Number(minute ?? 0),
    second: Number(second ?? 0),
    millisecond: Number((fraction ?? "").slice(0, 3).padEnd(3, "0")),
  };
  const asUtc = DateTime.makeZoned(parts, { timeZone: utc, adjustForTimeZone: true });
  if (Option.isNone(asUtc)) return undefined;
  const back = DateTime.toParts(asUtc.value);
  const same = (Object.keys(parts) as ReadonlyArray<keyof typeof parts>).every(
    (key) => back[key] === parts[key],
  );
  const finer = /[1-9]/u.test((fraction ?? "").slice(3));
  return same ? { parts, offset, finer } : undefined;
};

// A date or date-time without an offset is wall-clock time in zone. Messages keep their time in
// milliseconds, so a time between two milliseconds is the later one.
export const millisOf = (input: string, zone: DateTime.TimeZone) => {
  const parsed = partsOf(input);
  if (parsed === undefined) return undefined;
  const timeZone = parsed.offset === undefined ? zone : offsetOf(parsed.offset);
  return Option.getOrUndefined(
    Option.map(
      DateTime.makeZoned(parsed.parts, { timeZone, adjustForTimeZone: true }),
      (time) => DateTime.toEpochMillis(time) + (parsed.finer ? 1 : 0),
    ),
  );
};

// The description goes on the string, as JSON Schema keeps no annotation of a check it cannot write.
export const time = (description: string) =>
  Schema.String.annotate({ description }).check(
    Schema.makeFilter((input: string) => partsOf(input) !== undefined, {
      expected:
        "an ISO 8601 date such as 2026-12-18, or a date-time such as 2026-12-18T09:30 or 2026-12-18T09:30:00-08:00",
    }),
  );

export const isoAt = (at: number, zone: DateTime.TimeZone) =>
  DateTime.formatIsoOffset(DateTime.makeZonedUnsafe(at, { timeZone: zone }));
