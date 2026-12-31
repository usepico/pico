import * as Schema from "effect/Schema";
import { SessionId } from "@usepico/transcript/api";
import { closedIds, closedRows, required, rowsOf, type Seen } from "./fold.ts";
import { type Group, Grouping } from "./groups.ts";

export interface Valued {
  readonly grouping: Grouping;
  readonly groups: ReadonlyArray<Group>;
  readonly pins: ReadonlyArray<SessionId>;
  readonly moved: ReadonlyArray<SessionId>;
}

// `must` is the sessions of the group that it draws however many it has, before the current session and the focus
// are added. `moved` is the sessions that this window's user pinned or unpinned and the groups now show so.
export const Order = Schema.Struct({
  grouping: Grouping,
  moved: Schema.Array(SessionId),
  pins: Schema.Array(SessionId),
  groups: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      sessions: Schema.Array(SessionId),
      must: Schema.Array(SessionId),
    }),
  ),
});
export type Order = typeof Order.Type;

// What is drawn while the pointer is over the list: the order of the groups and of the sessions in each, which
// sessions each group draws, and whether it had a button to show or hide rows.
const HeldGroups = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    sessions: Schema.Array(SessionId),
    drawn: Schema.Array(SessionId),
    more: Schema.Boolean,
  }),
);

// A hold is made from one grouping and holds nothing of another: the groups of the other grouping are drawn as
// they come. `pinned` is the sessions that were drawn as pinned, which what a row offers follows.
export const Held = Schema.Struct({
  grouping: Grouping,
  groups: HeldGroups,
  pinned: Schema.Array(SessionId),
});
export type Held = typeof Held.Type;

export const orderOf = ({ grouping, groups, moved, pins }: Valued): Order => ({
  grouping,
  moved,
  pins,
  groups: groups.map(({ id, title, sessions }) => ({
    id,
    title,
    sessions: sessions.map((session) => session.id),
    must: sessions.filter(required).map((session) => session.id),
  })),
});

export const entered = (
  { grouping, groups, pins }: Valued,
  expanded: ReadonlySet<string>,
  seen: Seen,
): Held => ({
  grouping,
  pinned: pins,
  groups: groups.map(({ id, title, sessions }) => {
    const { rows, button } = rowsOf(id, sessions, {
      expanded: expanded.has(id),
      drawn: null,
      retained: false,
      seen,
    });
    return {
      id,
      title,
      sessions: sessions.map((session) => session.id),
      drawn: rows.map((session) => session.id),
      more: button !== null,
    };
  }),
});

// One rule for groups and for the sessions in a group: what was drawn keeps its place, and an entry that
// was not drawn goes where the new order has it, after the nearest entry before it that was drawn, or first.
const settle = <K>(held: ReadonlyArray<K>, now: ReadonlyArray<K>): Array<K> => {
  const drawn = new Set(held);
  const after = new Map<K | null, Array<K>>();
  let previous: K | null = null;
  for (const key of now)
    if (drawn.has(key)) previous = key;
    else after.set(previous, [...(after.get(previous) ?? []), key]);
  return [...(after.get(null) ?? []), ...held.flatMap((key) => [key, ...(after.get(key) ?? [])])];
};

// What is drawn after the groups change while the pointer is over the list.
// - A session pico has had since the pointer entered keeps its group, also when the value now lists it in another
//   group or in none. What was drawn stays drawn, what was folded stays folded, and an archived one keeps its place
//   for an Undo.
// - A session that no group had is new to pico. In a group that was held it is drawn at once, and so is each one
//   in `bring`. A group that was not held draws what its closed rule gives it, and keeps that from then on.
// - A group keeps its place and its rows when it goes and returns.
// - A session in `now.moved` is one that this window's user pinned or unpinned: it goes at once to the group the
//   value lists it in, drawn there, and that group joins at once.
// - A session pico has had since the pointer entered keeps the pinned state it was drawn with, so that its
//   buttons offer the same until the pointer leaves. A moved session, and one that is new to pico, take the
//   value's.
// - A group that is new in the value joins at once only when it holds a session new to pico, a moved one or no
//   session at all. Otherwise it waits for the pointer to leave.
// - A hold of another grouping holds nothing: every session is new to pico, so the hold starts anew from the
//   closed rule of each group of `now`.
export const folded = (held: Held, now: Order, bring: ReadonlySet<SessionId>): Held => {
  const heldGroups = held.grouping === now.grouping ? held.groups : [];
  const before = new Map(heldGroups.map((group) => [group.id, group]));
  const known = new Set(heldGroups.flatMap(({ sessions }) => sessions));
  const moved = new Set(now.moved);
  const admitted = now.groups.filter(
    ({ id, sessions }) =>
      before.has(id) ||
      sessions.length === 0 ||
      sessions.some((session) => !known.has(session) || moved.has(session)),
  );
  const home = new Map<SessionId, string>();
  for (const { id, sessions } of admitted)
    for (const session of sessions) if (moved.has(session)) home.set(session, id);
  for (const { id, sessions } of [...heldGroups, ...admitted])
    for (const session of sessions) if (!home.has(session)) home.set(session, id);
  const current = new Map(admitted.map((group) => [group.id, group]));
  const pinned = [
    ...new Set([
      ...now.pins.filter((session) => !known.has(session) || moved.has(session)),
      ...held.pinned.filter((session) => known.has(session) && !moved.has(session)),
    ]),
  ];
  return {
    grouping: now.grouping,
    pinned,
    groups: settle(
      heldGroups.map(({ id }) => id),
      admitted.map(({ id }) => id),
    ).map((id) => {
      const group = before.get(id);
      const listed = current.get(id);
      const mine = (listed?.sessions ?? []).filter((session) => home.get(session) === id);
      const sessions = settle(
        (group?.sessions ?? []).filter((session) => home.get(session) === id),
        mine,
      );
      const drawn = [
        ...new Set([
          ...(group === undefined
            ? closedIds(id, mine, new Set(listed?.must))
            : [...group.drawn, ...mine.filter((session) => !known.has(session))]),
          ...sessions.filter((session) => bring.has(session) || moved.has(session)),
        ]),
      ];
      return {
        id,
        title: listed?.title ?? group?.title ?? id,
        sessions,
        drawn,
        more: group?.more ?? drawn.length < sessions.length,
      };
    }),
  };
};

export interface Shown {
  readonly group: Group;
  readonly drawn: ReadonlySet<SessionId> | null;
  readonly retained: boolean;
}

export interface Drawn {
  readonly shown: ReadonlyArray<Shown>;
  readonly pinned: ReadonlySet<SessionId>;
}

export const withHeld = (
  { grouping, groups, moved, pins }: Valued,
  held: Held | null,
  bring: ReadonlySet<SessionId>,
): Drawn => {
  if (held === null)
    return {
      shown: groups.map((group) => ({ group, drawn: null, retained: false })),
      pinned: new Set(pins),
    };
  const listed = new Map(groups.flatMap((group) => group.sessions).map((each) => [each.id, each]));
  const byId = new Map(groups.map((group) => [group.id, group]));
  const settled = folded(held, orderOf({ grouping, groups, moved, pins }), bring);
  const shown = settled.groups.flatMap(({ id, title, sessions, drawn, more }) => {
    const rows = sessions.flatMap((session) => listed.get(session) ?? []);
    const group = byId.get(id);
    return group === undefined && rows.length === 0
      ? []
      : [
          {
            group: { id, title: group?.title ?? title, sessions: rows },
            drawn: new Set(drawn),
            retained: more,
          },
        ];
  });
  return { shown, pinned: new Set(settled.pinned) };
};

// A click on a heading or on the button of one group works that group out anew from what it shows now, and
// leaves the others as they are held.
export const reworked = (
  value: Valued,
  held: Held,
  group: string,
  bring: ReadonlySet<SessionId>,
  seen: Seen,
): Held => {
  const { shown } = withHeld(value, held, bring);
  const settled = folded(held, orderOf(value), bring);
  return {
    ...settled,
    groups: settled.groups.map((each) => {
      if (each.id !== group) return each;
      const sessions = shown.find((one) => one.group.id === group)?.group.sessions ?? [];
      const closed = closedRows(group, sessions, seen);
      const gone = each.drawn.filter((id) => !sessions.some((session) => session.id === id));
      return {
        ...each,
        drawn: [...closed.map((session) => session.id), ...gone],
        more: each.more || closed.length < sessions.length,
      };
    }),
  };
};
