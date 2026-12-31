import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { SessionId } from "@usepico/transcript/api";
import type { Focus, Seen } from "../../fold.ts";
import { folded, type Held, orderOf, reworked, type Valued } from "../../hold.ts";
import { TreeMessage } from "../tree-model.ts";

export const noGroups: Valued & {
  readonly drafts: ReadonlyArray<never>;
  readonly pins: ReadonlyArray<never>;
} = {
  grouping: "workspace",
  groups: [],
  drafts: [],
  pins: [],
  moved: [],
};
export const noFolds = {
  collapsed: [] as ReadonlyArray<string>,
  more: [] as ReadonlyArray<string>,
};

export type Queried<A> = AsyncResult.AsyncResult<A, unknown>;
const currentOf = (current: Queried<SessionId | null>) =>
  AsyncResult.getOrElse(current, () => null);
export const bringOf = (current: Queried<SessionId | null>) => {
  const session = currentOf(current);
  return new Set(session === null ? [] : [session]);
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
) =>
  held === null
    ? null
    : reworked(
        AsyncResult.getOrElse(queries.groups, () => noGroups),
        held,
        group,
        bringOf(queries.current),
        seenOf(queries.current, focus),
      );

export const groupsChanged = (result: Queried<Valued>) =>
  Option.match(AsyncResult.value(result), {
    onNone: () => undefined,
    onSome: ({ grouping, groups, moved }) =>
      TreeMessage.GroupsChanged({
        groups: orderOf({ grouping, groups, moved }),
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
) =>
  held &&
  folded(
    held,
    orderOf(AsyncResult.getOrElse(queries.groups, () => noGroups)),
    bringOf(queries.current),
  );
