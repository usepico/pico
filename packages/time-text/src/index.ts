import * as DateTime from "effect/DateTime";

// Show every time in model-facing text through this, in the daemon's local zone, so that plugins
// read alike and no local time reads as UTC.
export const localTime = (at: number, zone: DateTime.TimeZone) => {
  const iso = DateTime.formatIsoOffset(DateTime.makeZonedUnsafe(at, { timeZone: zone }));
  return `${iso.slice(0, 19)}${iso.slice(23)}`;
};
