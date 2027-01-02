import * as Schema from "effect/Schema";
import type { Mark } from "@usepico/unread/api";
import { SessionId } from "@usepico/transcript/api";
import { type Listed, pinnedGroup, recentGroup } from "./groups.ts";

const LIMITS: Record<string, number> = { [recentGroup]: 9, [pinnedGroup]: Infinity };
const LIMIT = 5;
const limitOf = (group: string) => LIMITS[group] ?? LIMIT;

export const Focus = Schema.Struct({
  session: Schema.NullOr(SessionId),
  more: Schema.NullOr(Schema.String),
});
export type Focus = typeof Focus.Type;

export interface Seen {
  readonly current: SessionId | null;
  readonly focus: Focus | null;
}

const mustDraw = (session: Listed, { current, focus }: Seen) =>
  session.draft || session.mark !== null || session.id === current || session.id === focus?.session;

export const required = (session: Listed) => mustDraw(session, { current: null, focus: null });

export const closedIds = (
  group: string,
  sessions: ReadonlyArray<SessionId>,
  must: ReadonlySet<SessionId>,
) => sessions.filter((session, at) => at < limitOf(group) || must.has(session));

// The rows a closed group draws when nothing is held: the first rows its limit allows, in the order given, and
// every row that has to be drawn, in its place.
export const closedRows = (group: string, sessions: ReadonlyArray<Listed>, seen: Seen) =>
  sessions.filter((session, at) => at < limitOf(group) || mustDraw(session, seen));

export interface Rows {
  readonly rows: ReadonlyArray<Listed>;
  readonly hidden: number;
  readonly button: string | null;
}

// `drawn` is the set that a held group keeps, null when nothing is held. `retained` keeps the button that a held
// group had, so that the rows below it stay where they are.
export const rowsOf = (
  group: string,
  sessions: ReadonlyArray<Listed>,
  options: {
    readonly expanded: boolean;
    readonly drawn: ReadonlySet<SessionId> | null;
    readonly retained: boolean;
    readonly seen: Seen;
  },
): Rows => {
  const { expanded, drawn, retained, seen } = options;
  const closed = closedRows(group, sessions, seen);
  const rows = expanded
    ? sessions
    : drawn === null
      ? closed
      : sessions.filter(
          ({ id }) => drawn.has(id) || id === seen.current || id === seen.focus?.session,
        );
  const hidden = sessions.length - rows.length;
  const wanted = expanded ? closed.length < sessions.length : hidden > 0;
  const kept = retained || seen.focus?.more === group;
  return {
    rows,
    hidden,
    button:
      !wanted && !kept
        ? null
        : expanded
          ? "Show less"
          : hidden > 0
            ? `Show ${hidden} more`
            : "Show more",
  };
};

const markOrder: ReadonlyArray<Mark> = ["needs you", "failed", "unread", "paused", "running"];

export const markCounts = (sessions: ReadonlyArray<Listed>) =>
  markOrder.flatMap((mark) => {
    const count = sessions.filter((session) => session.mark === mark).length;
    return count === 0 ? [] : [{ mark, count }];
  });

export interface Box {
  readonly top: number;
  readonly bottom: number;
}

// What the pill says: how many sessions that need the user are drawn but out of view, whether the nearest one is
// above the list's visible part, and which it is.
export const pillOf = <Row>(
  root: Box,
  rows: ReadonlyArray<{ readonly row: Row; readonly box: Box; readonly visible: boolean }>,
) => {
  const away = rows.flatMap(({ row, box, visible }) =>
    visible
      ? []
      : box.top < root.top
        ? [{ row, up: true, gap: root.top - box.bottom }]
        : [{ row, up: false, gap: box.top - root.bottom }],
  );
  const first = away.toSorted((a, b) => a.gap - b.gap)[0];
  return first === undefined ? null : { count: away.length, up: first.up, row: first.row };
};
