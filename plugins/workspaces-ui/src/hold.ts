import * as Schema from "effect/Schema";
import { SessionId } from "@usepico/transcript/api";
import { closedRows, rowsOf, type Seen } from "./fold.ts";
import type { Group } from "./groups.ts";

export const Order = Schema.Array(
  Schema.Struct({ id: Schema.String, sessions: Schema.Array(SessionId) }),
);
export type Order = typeof Order.Type;

// What is drawn while the pointer is over the list: the order of the groups and of the sessions in each, which
// sessions each group draws, and whether it had a button to show or hide rows.
export const Held = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    sessions: Schema.Array(SessionId),
    drawn: Schema.Array(SessionId),
    more: Schema.Boolean,
  }),
);
export type Held = typeof Held.Type;

export const orderOf = (groups: ReadonlyArray<Group>): Order =>
  groups.map(({ id, sessions }) => ({ id, sessions: sessions.map((session) => session.id) }));

export const entered = (
  groups: ReadonlyArray<Group>,
  expanded: ReadonlySet<string>,
  seen: Seen,
): Held =>
  groups.map(({ id, sessions }) => {
    const { rows, button } = rowsOf(id, sessions, {
      expanded: expanded.has(id),
      drawn: null,
      retained: false,
      seen,
    });
    return {
      id,
      sessions: sessions.map((session) => session.id),
      drawn: rows.map((session) => session.id),
      more: button !== null,
    };
  });

// One rule for groups and for the sessions in a group: what was drawn keeps its place, and an entry that
// was not drawn goes where the new order has it, after the nearest entry before it that was drawn, or first.
const settle = <K>(held: ReadonlyArray<K>, now: ReadonlyArray<K>, keepGone: boolean): Array<K> => {
  const drawn = new Set(held);
  const present = new Set(now);
  const after = new Map<K | null, Array<K>>();
  let previous: K | null = null;
  for (const key of now)
    if (drawn.has(key)) previous = key;
    else after.set(previous, [...(after.get(previous) ?? []), key]);
  return [
    ...(after.get(null) ?? []),
    ...held
      .filter((key) => keepGone || present.has(key))
      .flatMap((key) => [key, ...(after.get(key) ?? [])]),
  ];
};

// What is drawn after the groups change while the pointer is over the list. A group that is gone is not drawn, and
// when it returns it has its place and its rows again, as have the sessions that left and return. A session stays in the group it was drawn in, as long as that group exists, whatever the groups say now; one
// that is gone, such as an archived one, keeps its place, so that an Undo brings it back there. A session that
// was drawn stays drawn. A session that no group had before is new to pico and is drawn, and so is each one in
// `bring`; a session that a group had but did not draw stays folded, wherever it is now.
export const folded = (held: Held, now: Order, bring: ReadonlySet<SessionId>): Held => {
  const before = new Map(held.map((group) => [group.id, group]));
  const known = new Set(held.flatMap(({ sessions }) => sessions));
  const wasDrawn = new Set(held.flatMap(({ drawn }) => drawn));
  const listed = new Set(now.flatMap(({ sessions }) => sessions));
  const home = new Map<string, string>();
  for (const { id, sessions } of held)
    if (now.some((group) => group.id === id)) for (const session of sessions) home.set(session, id);
  return settle(
    held.map(({ id }) => id),
    now.map(({ id }) => id),
    true,
  ).map((id) => {
    const group = before.get(id);
    const mine = (now.find((each) => each.id === id)?.sessions ?? []).filter(
      (session) => (home.get(session) ?? id) === id,
    );
    const exists = now.some((each) => each.id === id);
    const sessions = settle(
      (group?.sessions ?? []).filter((session) => exists || !listed.has(session)),
      mine,
      true,
    );
    return {
      id,
      sessions,
      drawn: [
        ...new Set([
          ...(group?.drawn ?? []),
          ...mine.filter((session) => wasDrawn.has(session) || !known.has(session)),
          ...sessions.filter((session) => bring.has(session)),
        ]),
      ],
      more: group?.more ?? false,
    };
  });
};

export interface Shown {
  readonly group: Group;
  readonly drawn: ReadonlySet<SessionId> | null;
  readonly retained: boolean;
}

export const withHeld = (
  groups: ReadonlyArray<Group>,
  held: Held | null,
  bring: ReadonlySet<SessionId>,
): ReadonlyArray<Shown> => {
  if (held === null) return groups.map((group) => ({ group, drawn: null, retained: false }));
  const listed = new Map(groups.flatMap((group) => group.sessions).map((each) => [each.id, each]));
  const byId = new Map(groups.map((group) => [group.id, group]));
  return folded(held, orderOf(groups), bring).flatMap(({ id, sessions, drawn, more }) => {
    const group = byId.get(id);
    return group === undefined
      ? []
      : [
          {
            group: { ...group, sessions: sessions.flatMap((session) => listed.get(session) ?? []) },
            drawn: new Set(drawn),
            retained: more,
          },
        ];
  });
};

// A click on a heading or on the button of one group works that group out anew from what it shows now, and
// leaves the others as they are held.
export const reworked = (
  groups: ReadonlyArray<Group>,
  held: Held,
  group: string,
  bring: ReadonlySet<SessionId>,
  seen: Seen,
): Held => {
  const shown = withHeld(groups, held, bring);
  const settled = folded(held, orderOf(groups), bring);
  return settled.map((each) => {
    if (each.id !== group) return each;
    const sessions = shown.find((one) => one.group.id === group)?.group.sessions ?? [];
    const closed = closedRows(sessions, seen);
    const gone = each.drawn.filter((id) => !sessions.some((session) => session.id === id));
    return {
      ...each,
      drawn: [...closed.map((session) => session.id), ...gone],
      more: closed.length < sessions.length,
    };
  });
};
