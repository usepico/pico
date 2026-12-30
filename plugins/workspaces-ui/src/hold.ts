import * as Schema from "effect/Schema";
import { SessionId } from "@usepico/transcript/api";
import type { Group, Listed } from "./groups.ts";

// The order drawn in each group.
export const Held = Schema.Array(
  Schema.Struct({ id: Schema.String, sessions: Schema.Array(SessionId) }),
);
export type Held = typeof Held.Type;

export const heldOf = (groups: ReadonlyArray<Group>): Held =>
  groups.map(({ id, sessions }) => ({ id, sessions: sessions.map((session) => session.id) }));

// While the pointer is over the list, a session that was drawn stays in the group and the place it was
// drawn in, as long as that group exists, whatever the new groups say. One that was not drawn goes where
// the new order has it: after the nearest session before it that is drawn in its group, or first. The
// records are the new ones, so marks and times still change.
export const withHeld = (groups: ReadonlyArray<Group>, held: Held | null): ReadonlyArray<Group> => {
  if (held === null) return groups;
  const open = new Set(groups.map(({ id }) => id));
  const home = new Map<string, string>();
  const place = new Map<string, number>();
  for (const { id, sessions } of held)
    if (open.has(id))
      sessions.forEach((session, nth) => {
        home.set(session, id);
        place.set(session, nth);
      });
  const known = new Map<string, Array<Listed>>();
  for (const session of groups.flatMap((group) => group.sessions)) {
    const id = home.get(session.id);
    if (id !== undefined) known.set(id, [...(known.get(id) ?? []), session]);
  }
  return groups.map((group) => {
    const kept = (known.get(group.id) ?? []).toSorted(
      (a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0),
    );
    const after = new Map<string | null, Array<Listed>>();
    let previous: string | null = null;
    for (const session of group.sessions) {
      const id = home.get(session.id);
      if (id === group.id) previous = session.id;
      else if (id === undefined) after.set(previous, [...(after.get(previous) ?? []), session]);
    }
    return {
      ...group,
      sessions: [
        ...(after.get(null) ?? []),
        ...kept.flatMap((session) => [session, ...(after.get(session.id) ?? [])]),
      ],
    };
  });
};
