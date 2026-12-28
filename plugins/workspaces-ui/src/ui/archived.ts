import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { LoopApi } from "@usepico/loop/api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { Daemon } from "@usepico/ui/client";
import type { SessionGroup } from "../tree.ts";
import { isMissing } from "./menu-commands.ts";

const Ids = Schema.Array(SessionId);

export class Archived extends Query.StreamService<Archived>()("pico/workspaces-ui/Archived", {
  success: Ids,
  error: Schema.String,
  persist: true,
}) {}

// The query sends the tree a list only when its ids change, so a run's start or end draws nothing.
// Only pico/loop being off means nobody is archived. Any other failure keeps the ids known so far, which the
// device also keeps, and the list of sessions, which comes anew at each connection, asks once more.
export const archivedIds = Archived.toLayer(
  Daemon.useSync((daemon) => () => {
    const ids = daemon
      .subscribe(LoopApi.actions.states, {})
      .pipe(Stream.map((states) => states.filter((row) => row.archived).map((row) => row.session)));
    const none = Stream.concat(Stream.succeed<typeof Ids.Type>([]), Stream.never);
    const settled = (asked: typeof ids) =>
      asked.pipe(Stream.catch((failed) => (isMissing(failed) ? none : Stream.fail(failed))));
    return ids.pipe(
      Stream.catch((failed) =>
        isMissing(failed)
          ? none
          : daemon
              .subscribe(TranscriptApi.actions.sessions, {})
              .pipe(Stream.switchMap(() => settled(ids))),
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
