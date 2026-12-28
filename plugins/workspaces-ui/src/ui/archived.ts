import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { LoopApi } from "@usepico/loop/api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { Daemon } from "@usepico/ui/client";
import type { SessionGroup } from "../tree.ts";

const Ids = Schema.Array(SessionId);

export class Archived extends Query.StreamService<Archived>()("pico/workspaces-ui/Archived", {
  success: Ids,
  error: Schema.String,
}) {}

const isSame = (a: typeof Ids.Type, b: typeof Ids.Type) =>
  a.length === b.length && a.every((id, nth) => id === b[nth]);

// The archived sessions, sorted so that a run's start or end, which changes no id, sends the tree nothing.
// A subscription ends at its first failure, such as pico/loop being off, so after one the list of sessions,
// which comes anew at each connection, asks again; until pico/loop answers, no session counts as archived.
export const archivedIds = Archived.toLayer(
  Daemon.useSync((daemon) => () => {
    const ids = daemon.subscribe(LoopApi.actions.states, {}).pipe(
      Stream.map((states) =>
        states
          .filter((row) => row.archived)
          .map((row) => row.session)
          .toSorted(),
      ),
      Stream.changesWith(isSame),
    );
    const none = Stream.concat(Stream.succeed<typeof Ids.Type>([]), Stream.never);
    const ask = ids.pipe(Stream.catch(() => none));
    return ids.pipe(
      Stream.catch(() =>
        daemon.subscribe(TranscriptApi.actions.sessions, {}).pipe(Stream.switchMap(() => ask)),
      ),
      Stream.mapError((failed) => (failed._tag === "Failed" ? failed.message : failed.reason)),
    );
  }),
);

export const withoutArchived = (
  groups: ReadonlyArray<SessionGroup>,
  hidden: ReadonlySet<SessionId>,
): ReadonlyArray<SessionGroup> =>
  hidden.size === 0
    ? groups
    : groups.map((group) => ({
        ...group,
        sessions: group.sessions.filter(({ id }) => !hidden.has(id)),
      }));
