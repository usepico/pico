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

const dayNumber = ({ year, month, day }: { year: number; month: number; day: number }) =>
  Date.UTC(year, month - 1, day) / 86_400_000;

const partsOf = (at: number, zone: DateTime.TimeZone) =>
  DateTime.toParts(DateTime.setZone(DateTime.makeUnsafe(at), zone));

const dayOf = (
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
