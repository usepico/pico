import * as DateTime from "effect/DateTime";

const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

// The local calendar day as a number that counts days, so that a day of 23 or 25 hours is one step.
const dayNumber = ({ year, month, day }: { year: number; month: number; day: number }) =>
  Date.UTC(year, month - 1, day) / 86_400_000;

const partsOf = (at: number, zone: DateTime.TimeZone) =>
  DateTime.toParts(DateTime.setZone(DateTime.makeUnsafe(at), zone));

// The heading of the group a time belongs to, read on the local calendar. A heading and its key name the same
// group, so a group that the clock moves into another heading has another key as well.
export const dayOf = (
  at: number,
  now: number,
  zone: DateTime.TimeZone = DateTime.zoneMakeLocal(),
): { readonly key: string; readonly label: string } => {
  const time = partsOf(at, zone);
  const today = partsOf(now, zone);
  const ago = dayNumber(today) - dayNumber(time);
  if (ago <= 0) return { key: "today", label: "Today" };
  if (ago === 1) return { key: "yesterday", label: "Yesterday" };
  const month = months[time.month - 1] ?? "";
  const key = `${time.year}-${time.month}`;
  if (time.year !== today.year) return { key, label: `${month} ${time.year}` };
  return time.month === today.month ? { key, label: `Earlier in ${month}` } : { key, label: month };
};

export interface Day<T> {
  readonly key: string;
  readonly label: string;
  readonly items: ReadonlyArray<T>;
}

// Items newest first, in the groups of their days, in the same order.
export const byDay = <T extends { readonly last: number }>(
  items: ReadonlyArray<T>,
  now: number,
): ReadonlyArray<Day<T>> => {
  const zone = DateTime.zoneMakeLocal();
  const days = new Array<{ key: string; label: string; items: Array<T> }>();
  for (const item of items) {
    const { key, label } = dayOf(item.last, now, zone);
    const open = days.at(-1);
    if (open?.key === key) open.items.push(item);
    else days.push({ key, label, items: [item] });
  }
  return days;
};
