const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

// The floor of the age, as the time of the last message in a row: now under a minute (also for a time in the
// future), then minutes, hours, days, and weeks from 7 days.
export const ageLabel = (at: number, now: number): string => {
  const age = now - at;
  if (age < minute) return "now";
  if (age < hour) return `${Math.floor(age / minute)}m`;
  if (age < day) return `${Math.floor(age / hour)}h`;
  if (age < 7 * day) return `${Math.floor(age / day)}d`;
  return `${Math.floor(age / (7 * day))}w`;
};

const ago = (at: number, now: number) => {
  const label = ageLabel(at, now);
  return label === "now" ? "just now" : `${label} ago`;
};

// The line of a row's tooltip between its title and its id. A lastMessage equal to created means nothing
// counted as a message yet.
export const sinceLine = (
  { lastMessage, created }: { readonly lastMessage: number; readonly created: number },
  now: number,
): string =>
  lastMessage === created
    ? `Created ${ago(created, now)}`
    : `Last message ${ago(lastMessage, now)}`;
