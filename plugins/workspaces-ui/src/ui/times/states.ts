import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { LoopApi } from "@usepico/loop/api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import { type SessionGroup, unplacedKey } from "../../tree.ts";
import { isMissing } from "../failed.ts";

export const Settled = Schema.Struct({
  archived: Schema.Array(SessionId),
  messages: Schema.Array(Schema.Struct({ session: SessionId, at: Schema.Int })),
});
export type Settled = typeof Settled.Type;

const nothing: Settled = { archived: [], messages: [] };

export class States extends Query.StreamService<States>()("pico/workspaces-ui/States", {
  success: Settled,
  error: Schema.String,
  persist: true,
}) {}

// The query sends the tree a list only when an archived id or the time of a message changes, so a run's start
// draws nothing. No failure ends it: each new list of sessions, which comes anew at each connection, asks
// again. Until then a failure shows nothing archived and no message time when pico/loop is off, and else what is
// known so far.
export const sessionStates = States.toLayer(
  Daemon.useSync((daemon) => () => {
    const ids = daemon.subscribe(LoopApi.actions.states, {}).pipe(
      Stream.map((states): Settled => ({
        archived: states.filter((row) => row.archived).map((row) => row.session),
        messages: states.flatMap((row) =>
          row.lastMessage === null ? [] : [{ session: row.session, at: row.lastMessage }],
        ),
      })),
    );
    const shown = (failed: DaemonFailed) =>
      Stream.concat(
        Stream.fromEffect(
          isMissing(failed)
            ? Effect.succeed(nothing)
            : Effect.map(States.peek({}), (known) => AsyncResult.getOrElse(known, () => nothing)),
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
    : groups
        .map((group) => ({
          ...group,
          sessions: group.sessions.filter(({ id }) => !hidden.has(id)),
        }))
        .filter(
          ({ key, drafts, sessions }) =>
            key !== unplacedKey || drafts.length > 0 || sessions.length > 0,
        );
