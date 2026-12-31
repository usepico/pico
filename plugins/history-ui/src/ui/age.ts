const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

// The floor of the age, as the sidebar shows it: now under a minute (also for a time in the future), then
// minutes, hours, days, and weeks from 7 days.
export const ageLabel = (at: number, now: number): string => {
  const age = now - at;
  if (age < minute) return "now";
  if (age < hour) return `${Math.floor(age / minute)}m`;
  if (age < day) return `${Math.floor(age / hour)}h`;
  if (age < 7 * day) return `${Math.floor(age / day)}d`;
  return `${Math.floor(age / (7 * day))}w`;
};
