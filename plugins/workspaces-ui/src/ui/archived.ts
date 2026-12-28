import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { LoopApi } from "@usepico/loop/api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import type { SessionGroup } from "../tree.ts";
import { isMissing } from "./menu-commands.ts";

const Ids = Schema.Array(SessionId);

export class Archived extends Query.StreamService<Archived>()("pico/workspaces-ui/Archived", {
  success: Ids,
  error: Schema.String,
  persist: true,
}) {}

// The query sends the tree a list only when its ids change, so a run's start or end draws nothing. No
// failure ends it: each new list of sessions, which comes anew at each connection, asks again. Until
// then a failure shows nobody archived when pico/loop is off, and else the ids known so far, or none.
export const archivedIds = Archived.toLayer(
  Daemon.useSync((daemon) => () => {
    const ids = daemon
      .subscribe(LoopApi.actions.states, {})
      .pipe(Stream.map((states) => states.filter((row) => row.archived).map((row) => row.session)));
    const shown = (failed: DaemonFailed) =>
      Stream.concat(
        Stream.fromEffect(
          isMissing(failed)
            ? Effect.succeed<typeof Ids.Type>([])
            : Effect.map(Archived.peek({}), (known) => AsyncResult.getOrElse(known, () => [])),
        ),
        Stream.never,
      );
    const ask = ids.pipe(Stream.catch(shown));
    const retry = daemon
      .subscribe(TranscriptApi.actions.sessions, {})
      .pipe(Stream.switchMap(() => ask));
    return ids.pipe(
      Stream.catch(() => retry),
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
