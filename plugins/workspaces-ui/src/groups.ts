import * as Schema from "effect/Schema";
import { SessionId } from "@usepico/transcript/api";
import { Mark } from "@usepico/unread/api";
import type { UiHook } from "@usepico/ui/client";
import { WorkspaceId } from "@usepico/workspaces/api";
import { type SessionGroup, unplacedKey } from "./tree.ts";

export const Session = Schema.Struct({
  id: SessionId,
  title: Schema.String,
  created: Schema.Finite,
  lastMessage: Schema.Finite,
  mark: Schema.NullOr(Mark),
  workspace: Schema.NullOr(Schema.Struct({ id: WorkspaceId, name: Schema.String })),
});
export type Session = typeof Session.Type;

export const Listed = Schema.Struct({ ...Session.fields, draft: Schema.Boolean });
export type Listed = typeof Listed.Type;

export const Group = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  sessions: Schema.Array(Listed),
});
export type Group = typeof Group.Type;

export const Grouping = Schema.Literals(["workspace", "needs-you"]);
export type Grouping = typeof Grouping.Type;

const ownPrefix = "pico/workspaces-ui/";
export const needsYouGroup = `${ownPrefix}needs-you`;
export const recentGroup = `${ownPrefix}recent`;
export const pinnedGroup = `${ownPrefix}pinned`;
const unplacedGroup = `${ownPrefix}${unplacedKey}`;

const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export const createdOf = (id: SessionId) => {
  let time = 0;
  for (let at = 0; at < 10; at++) time = time * 32 + alphabet.indexOf(id.charAt(at));
  return time;
};

const isWorkspace = Schema.is(WorkspaceId);

const newestFirst = (a: Listed, b: Listed) => b.lastMessage - a.lastMessage;

type Workspaces = ReadonlyArray<{
  readonly workspace: { readonly id: string; readonly name: string };
}>;

export const valueOf = (
  groups: ReadonlyArray<SessionGroup>,
  workspaces: Workspaces,
  marks: ReadonlyMap<SessionId, Mark>,
  messages: ReadonlyMap<SessionId, number>,
): ReadonlyArray<Group> =>
  groups.map(({ key, name, drafts, sessions }) => {
    const own = isWorkspace(key) ? { id: key, name } : null;
    const named = (id: string | null) => {
      const found = workspaces.find((each) => each.workspace.id === id)?.workspace;
      return found !== undefined && isWorkspace(found.id)
        ? { id: found.id, name: found.name }
        : null;
    };
    return {
      id: own === null ? `${ownPrefix}${key}` : key,
      title: name,
      sessions: [
        ...drafts.map((draft): Listed => ({
          id: draft.id,
          title: draft.name,
          created: createdOf(draft.id),
          lastMessage: createdOf(draft.id),
          mark: null,
          workspace: named(draft.workspace),
          draft: true,
        })),
        ...sessions
          .map(({ id, title }): Listed => ({
            id,
            title,
            created: createdOf(id),
            lastMessage: messages.get(id) ?? createdOf(id),
            mark: marks.get(id) ?? null,
            workspace: own,
            draft: false,
          }))
          .toSorted(newestFirst),
      ],
    };
  });

export const isAsking = (session: Listed) =>
  session.mark === "needs you" || session.mark === "failed";

// The listed sessions that pins names, in the order of the pins. A pin of a session the list does not have, an
// archived one or one in a closed workspace, shows nothing.
const pinnedIn = (all: ReadonlyArray<Listed>, pins: ReadonlyArray<SessionId>) => {
  const listed = new Map(all.map((session) => [session.id, session]));
  return pins.flatMap((id) => listed.get(id) ?? []);
};

const pinnedGroupOf = (sessions: ReadonlyArray<Listed>): ReadonlyArray<Group> =>
  sessions.length === 0 ? [] : [{ id: pinnedGroup, title: "Pinned", sessions }];

export const pinnedFirst = (
  groups: ReadonlyArray<Group>,
  pins: ReadonlyArray<SessionId>,
): ReadonlyArray<Group> => {
  const pinned = pinnedIn(
    groups.flatMap(({ sessions }) => sessions),
    pins,
  );
  const taken = new Set(pinned.map(({ id }) => id));
  return [
    ...pinnedGroupOf(pinned),
    ...groups
      .map((group) => ({
        ...group,
        sessions: group.sessions.filter(({ id }) => !taken.has(id)),
      }))
      .filter(({ id, sessions }) => id !== unplacedGroup || sessions.length > 0),
  ];
};

export const byStatus = (
  groups: ReadonlyArray<Group>,
  pins: ReadonlyArray<SessionId>,
): ReadonlyArray<Group> => {
  const all = groups.flatMap(({ sessions }) => sessions);
  const needs = all.filter(isAsking);
  const pinned = pinnedIn(
    all.filter((session) => !isAsking(session)),
    pins,
  );
  const taken = new Set(pinned.map(({ id }) => id));
  const rest = all.filter((session) => !isAsking(session) && !taken.has(session.id));
  return [
    { id: needsYouGroup, title: "Needs you", sessions: needs.toSorted(newestFirst) },
    ...pinnedGroupOf(pinned),
    {
      id: recentGroup,
      title: "Recent",
      sessions: [
        ...rest.filter(({ draft }) => draft).toSorted(newestFirst),
        ...rest.filter(({ draft }) => !draft).toSorted(newestFirst),
      ],
    },
  ].filter(({ sessions }) => sessions.length > 0);
};

// A group names the workspace of its rows when its heading does not: every group of "Needs you first", and Pinned.
export const namesWorkspace = (grouping: Grouping, group: string) =>
  grouping === "needs-you" || group === pinnedGroup;

// Pinned has a total beside the others in "Needs you first", and by workspace only while it is collapsed with no
// mark to show, as the total then says what the heading holds.
export const totalled = (grouping: Grouping, group: string, collapsed: boolean, marked: boolean) =>
  group === needsYouGroup ||
  group === recentGroup ||
  (group === pinnedGroup && (grouping === "needs-you" || (collapsed && !marked)));

const same = (a: Listed, b: Listed) =>
  a.id === b.id &&
  a.title === b.title &&
  a.created === b.created &&
  a.lastMessage === b.lastMessage &&
  a.mark === b.mark &&
  a.draft === b.draft &&
  a.workspace?.id === b.workspace?.id &&
  a.workspace?.name === b.workspace?.name;

export const rules = ({
  plugin,
  input,
  output,
}: UiHook.Ran<ReadonlyArray<Group>>): string | undefined => {
  const groups = new Set(input.map(({ id }) => id));
  const sessions = new Map(input.flatMap((group) => group.sessions).map((s) => [s.id, s]));
  const outGroups = new Set<string>();
  const outSessions = new Set<string>();
  for (const group of output) {
    if (!groups.has(group.id) && !group.id.startsWith(`${plugin}/`))
      return `added the group ${group.id}, which is outside ${plugin}/`;
    if (outGroups.has(group.id)) return `lists the group ${group.id} twice`;
    outGroups.add(group.id);
    for (const session of group.sessions) {
      const given = sessions.get(session.id);
      if (given === undefined)
        return `lists the session ${session.id}, which was not in the value it got`;
      if (outSessions.has(session.id)) return `lists the session ${session.id} twice`;
      outSessions.add(session.id);
      if (!same(session, given))
        return `changed the session ${session.id}, which a handler may move or leave out but not edit`;
    }
  }
  return undefined;
};

// A draft that a handler left out comes back at the top of its own group, or else in that group's heading put
// back above the others, so that a draft is never lost from the list.
export const withDraftsBack = (
  original: ReadonlyArray<Group>,
  output: ReadonlyArray<Group>,
): ReadonlyArray<Group> => {
  const present = new Set(output.flatMap((group) => group.sessions.map(({ id }) => id)));
  const lost = original.flatMap((group) => {
    const drafts = group.sessions.filter(({ draft, id }) => draft && !present.has(id));
    return drafts.length === 0 ? [] : [{ ...group, sessions: drafts }];
  });
  if (lost.length === 0) return output;
  const back = new Map(lost.map((group) => [group.id, group.sessions]));
  const stayed = output.map((group) => {
    const drafts = back.get(group.id);
    if (drafts === undefined) return group;
    back.delete(group.id);
    return { ...group, sessions: [...drafts, ...group.sessions] };
  });
  return [...lost.filter((group) => back.has(group.id)), ...stayed];
};
