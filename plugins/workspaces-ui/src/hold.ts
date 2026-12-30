import * as Schema from "effect/Schema";
import { SessionId } from "@usepico/transcript/api";
import type { Group } from "./groups.ts";

// The order drawn in each group.
export const Held = Schema.Array(
  Schema.Struct({ id: Schema.String, sessions: Schema.Array(SessionId) }),
);
export type Held = typeof Held.Type;

export const heldOf = (groups: ReadonlyArray<Group>): Held =>
  groups.map(({ id, sessions }) => ({ id, sessions: sessions.map((session) => session.id) }));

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

// The order to draw while the pointer is over the list. A group that is gone leaves. A session stays in the
// group it was drawn in, as long as that group exists, whatever the groups say now; one that is gone, such
// as an archived one, keeps its place, so that an Undo brings it back there.
const settled = (held: Held, now: Held): Held => {
  const kept = new Map(held.map(({ id, sessions }) => [id, sessions]));
  const home = new Map<string, string>();
  for (const { id, sessions } of held)
    if (now.some((group) => group.id === id)) for (const session of sessions) home.set(session, id);
  return settle(
    held.map(({ id }) => id),
    now.map(({ id }) => id),
    false,
  ).map((id) => ({
    id,
    sessions: settle(
      kept.get(id) ?? [],
      (now.find((group) => group.id === id)?.sessions ?? []).filter(
        (session) => (home.get(session) ?? id) === id,
      ),
      true,
    ),
  }));
};

// What is drawn after the groups change while the pointer is over the list, which is the order to hold from then on.
export const folded = (held: Held | null, now: Held): Held | null => held && settled(held, now);

// The groups in the order that settled gives, with the records of the new groups, so marks and times change.
export const withHeld = (groups: ReadonlyArray<Group>, held: Held | null): ReadonlyArray<Group> => {
  if (held === null) return groups;
  const listed = new Map(groups.flatMap((group) => group.sessions).map((each) => [each.id, each]));
  const byId = new Map(groups.map((group) => [group.id, group]));
  return settled(held, heldOf(groups)).flatMap(({ id, sessions }) => {
    const group = byId.get(id);
    return group === undefined
      ? []
      : [{ ...group, sessions: sessions.flatMap((session) => listed.get(session) ?? []) }];
  });
};
