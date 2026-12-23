import * as DateTime from "effect/DateTime";

export const localTime = (at: number, zone: DateTime.TimeZone) => {
  const iso = DateTime.formatIsoOffset(DateTime.makeZonedUnsafe(at, { timeZone: zone }));
  return `${iso.slice(0, 19)}${iso.slice(23)}`;
};
