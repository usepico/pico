import * as Schema from "effect/Schema";
import { SessionId } from "@usepico/transcript/api";
import { Workspace } from "@usepico/workspaces/api";

export const Root = Schema.Struct({
  id: SessionId,
  title: Schema.NullOr(Schema.String),
  // The time of the newest message, or of the session's creation while it has none.
  last: Schema.Finite,
  archived: Schema.Boolean,
  workspace: Schema.NullOr(Workspace),
});
export type Root = typeof Root.Type;

export interface Lists {
  readonly sessions: ReadonlyArray<SessionId>;
  readonly children: ReadonlySet<SessionId>;
  readonly states: ReadonlyMap<
    SessionId,
    { readonly archived: boolean; readonly lastMessage: number | null }
  >;
  readonly titles: ReadonlyMap<SessionId, string | null>;
  readonly workspaces: ReadonlyArray<{
    readonly workspace: Workspace;
    readonly sessions: ReadonlyArray<SessionId>;
  }>;
}

const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

// The time in milliseconds that the first ten characters of a ULID hold.
export const createdOf = (id: string) => {
  let time = 0;
  for (let at = 0; at < 10; at++) time = time * 32 + alphabet.indexOf(id.charAt(at));
  return time;
};

// The root sessions, newest last message first. A list that is not there, such as the states while pico/loop
// is off, holds nothing, so its sessions are not archived and have no message.
export const rootsOf = ({ sessions, children, states, titles, workspaces }: Lists) => {
  const placed = new Map<SessionId, Workspace>();
  for (const { workspace, sessions: inside } of workspaces)
    for (const session of inside) placed.set(session, workspace);
  return sessions
    .filter((id) => !children.has(id))
    .map((id): Root => ({
      id,
      title: titles.get(id) ?? null,
      last: states.get(id)?.lastMessage ?? createdOf(id),
      archived: states.get(id)?.archived ?? false,
      workspace: placed.get(id) ?? null,
    }))
    .toSorted((a, b) => b.last - a.last || (a.id < b.id ? 1 : -1));
};

const same = (a: Root, b: Root) =>
  a.title === b.title &&
  a.last === b.last &&
  a.archived === b.archived &&
  a.workspace?.id === b.workspace?.id &&
  a.workspace?.name === b.workspace?.name &&
  a.workspace?.archived === b.workspace?.archived;

// The roots with the object of each one that did not change, so that a row of it is not drawn again.
export const keeping = (before: ReadonlyArray<Root>, now: ReadonlyArray<Root>) => {
  const held = new Map(before.map((root) => [root.id, root]));
  return now.map((root) => {
    const old = held.get(root.id);
    return old !== undefined && same(old, root) ? old : root;
  });
};
