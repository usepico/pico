import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { SessionId } from "@usepico/transcript/api";
import type { Focus, Seen } from "../../fold.ts";
import { type Brought, folded, type Held, orderOf, reworked, type Valued } from "../../hold.ts";
import type { Undo } from "../notice.ts";
import { TreeMessage } from "../tree-model.ts";

export const noGroups: Valued & { readonly drafts: ReadonlyArray<never> } = {
  grouping: "workspace",
  groups: [],
  drafts: [],
};
export const noFolds = {
  collapsed: [] as ReadonlyArray<string>,
  more: [] as ReadonlyArray<string>,
};

export type Queried<A> = AsyncResult.AsyncResult<A, unknown>;
const currentOf = (current: Queried<SessionId | null>) =>
  AsyncResult.getOrElse(current, () => null);
export const undoneBy = (undo: Undo) => (undo._tag === "Session" ? [undo.session] : []);
export const bringOf = (
  current: Queried<SessionId | null>,
  returned: ReadonlyArray<SessionId>,
): Brought => {
  const session = currentOf(current);
  return { bring: new Set(session === null ? [] : [session]), returned: new Set(returned) };
};
export const seenOf = (current: Queried<SessionId | null>, focus: Focus | null): Seen => ({
  current: currentOf(current),
  focus,
});

export const reheld = (
  held: Held | null,
  queries: {
    readonly groups: Queried<Valued>;
    readonly current: Queried<SessionId | null>;
  },
  group: string,
  focus: Focus | null,
  returned: ReadonlyArray<SessionId>,
) =>
  held === null
    ? null
    : reworked(
        AsyncResult.getOrElse(queries.groups, () => noGroups),
        held,
        group,
        bringOf(queries.current, returned),
        seenOf(queries.current, focus),
      );

export const groupsChanged = (result: Queried<Valued>) =>
  Option.match(AsyncResult.value(result), {
    onNone: () => undefined,
    onSome: ({ grouping, groups }) =>
      TreeMessage.GroupsChanged({
        groups: orderOf({ grouping, groups }),
        drafts: groups.flatMap(({ id, sessions }) =>
          sessions.filter(({ draft }) => draft).map(({ id: session }) => ({ session, group: id })),
        ),
      }),
  });

export const draftsRead = (
  result: Queried<{ readonly rows: ReadonlyArray<{ readonly id: SessionId }> }>,
) =>
  Option.match(AsyncResult.value(result), {
    onNone: () => undefined,
    onSome: ({ rows }) => TreeMessage.DraftsRead({ drafts: rows.map(({ id }) => id) }),
  });

// The groups a new draft opens: a draft that the first read of the drafts did not have, in a group that is closed.
export const draftsToOpen = (
  seen: ReadonlyArray<SessionId> | null,
  drafts: ReadonlyArray<{ readonly session: SessionId; readonly group: string }>,
  collapsed: ReadonlyArray<string>,
) =>
  seen === null
    ? []
    : drafts.flatMap(({ session, group }) =>
        !seen.includes(session) && collapsed.includes(group) ? [group] : [],
      );

export const refolded = (
  held: Held | null,
  queries: {
    readonly groups: Queried<Valued>;
    readonly current: Queried<SessionId | null>;
  },
  returned: ReadonlyArray<SessionId>,
) =>
  held &&
  folded(
    held,
    orderOf(AsyncResult.getOrElse(queries.groups, () => noGroups)),
    bringOf(queries.current, returned),
  );
