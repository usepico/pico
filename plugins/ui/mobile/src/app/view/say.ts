import type { HostRow } from "../../page/api.ts";
import type { Clock, CountsView, Line } from "../api.ts";
import type { Waiting } from "../service/attention.ts";

const DAY = 24 * 60 * 60 * 1000;

// The calendar day of a time in the phone's time zone, as a number of days that compares and subtracts.
const dayOf = (time: number, timeZone: string) => {
  const [year, month, day] = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone,
  })
    .format(time)
    .split("-")
    .map(Number);
  return Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1) / DAY;
};

export const badgeText = (count: number) => (count > 99 ? "99+" : String(count));

export const needs = (count: number) => (count === 1 ? "1 needs you" : `${count} need you`);

// "18:40" for a time today, the weekday for the last six days, and the date for an earlier one, in the phone's locale and
// hour setting.
export const sinceText = (since: number, now: number, { locale, hour12, timeZone }: Clock) => {
  const days = dayOf(now, timeZone) - dayOf(since, timeZone);
  if (days <= 0) {
    return new Intl.DateTimeFormat(locale, {
      hour: "numeric",
      minute: "2-digit",
      hour12,
      timeZone,
    }).format(since);
  }
  return new Intl.DateTimeFormat(
    locale,
    days < 7 ? { weekday: "long", timeZone } : { month: "short", day: "numeric", timeZone },
  ).format(since);
};

// How long a session has waited, for a row of the sheet: "just now" for the first minute. since is the host's clock, so a wait is never negative.
export const waitingText = (since: number, now: number) => {
  const minutes = Math.floor(Math.max(0, now - since) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `waiting ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `waiting ${hours} h` : `waiting ${Math.floor(hours / 24)} d`;
};

// What the icon draws, the words of the sheet and of the bar, and whether the words ask for an answer.
export interface Look {
  readonly mark: "idle" | "running" | "offline";
  // The words at the right end of a row in the sheet.
  readonly full: string;
  // The first part of them, which the bar puts under the name.
  readonly short: string;
  readonly hot: boolean;
}

const plain = (mark: Look["mark"], text: string): Look => ({
  mark,
  full: text,
  short: text,
  hot: false,
});

export const lookOf = (host: HostRow, line: Line | undefined, now: number, clock: Clock): Look => {
  if (!host.paired || line?._tag === "Refused") return plain("offline", "No longer paired");
  switch (line?._tag) {
    case undefined:
    case "Connecting":
      return plain("idle", "Connecting…");
    case "Offline":
      return plain(
        "offline",
        line.since === null ? "Offline" : `Offline since ${sinceText(line.since, now, clock)}`,
      );
    case "Connected": {
      if (line.attention === null) return plain("idle", "Connected");
      const waiting = line.attention.waiting.length;
      const { running } = line.attention;
      const parts = [
        ...(waiting > 0 ? [needs(waiting)] : []),
        ...(running > 0 ? [`${running} running`] : []),
      ];
      const mark = running > 0 ? "running" : "idle";
      if (parts.length === 0) return plain(mark, "Nothing running");
      return { mark, full: parts.join(", "), short: parts[0] ?? "", hot: waiting > 0 };
    }
  }
};

export const waitingOf = (line: Line | undefined) =>
  line?._tag === "Connected" && line.attention !== null ? line.attention.waiting : [];

// A host that waits for an answer counts where the user can go to it: only hosts that are connected and not the one shown.
const othersWaiting = (view: CountsView, hosts: ReadonlyArray<HostRow>, shown: string | null) =>
  hosts
    .filter((host) => host.hostId !== shown && host.paired)
    .map((host) => ({
      host,
      waiting: waitingOf(view.lines[host.hostId]),
    }));

export interface NeedsYou {
  readonly host: HostRow;
  readonly session: string;
  readonly since: number;
  readonly about: string | null;
}

// One row for each session of another host that waits, the oldest first.
export const needsYou = (
  view: CountsView,
  hosts: ReadonlyArray<HostRow>,
  shown: string | null,
): ReadonlyArray<NeedsYou> =>
  othersWaiting(view, hosts, shown)
    .flatMap(({ host, waiting }) => waiting.map((row: Waiting) => ({ host, ...row })))
    .toSorted((a, b) => a.since - b.since);
