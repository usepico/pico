import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { LoopApi } from "@usepico/loop/api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import { WorkspacesApi } from "@usepico/workspaces/api";

// Saved by the window, so that an archived conversation shows its notice while pico is away.
export class ArchivedIds extends Query.StreamService<ArchivedIds>()(
  "pico/conversation-ui/ArchivedIds",
  { success: Schema.Array(SessionId), persist: true },
) {}

const awayAfter = "100 millis";

const isMissing = (failed: DaemonFailed) => failed._tag === "Failed" && failed.invalid === true;

// A restored value is `waiting` until pico sends the first list, and the notice does not show a waiting one: the
// session may have been unarchived while the window was closed. A window that starts while pico is away gets no
// list, so a call that fails with Offline, made when the list has not come after a moment, sends the restored
// value again, which settles it.
const settledWhileAway = (daemon: typeof Daemon.Service) =>
  Stream.unwrap(
    Effect.gen(function* () {
      yield* Effect.sleep(awayAfter);
      const stale = (held: AsyncResult.AsyncResult<ReadonlyArray<SessionId>, never>) =>
        AsyncResult.isWaiting(held) && Option.isSome(AsyncResult.value(held));
      if (!stale(yield* ArchivedIds.peek({}))) return Stream.empty;
      const probe = yield* Effect.result(daemon.call(WorkspacesApi.actions.list, {}));
      if (probe._tag === "Success" || probe.failure._tag !== "Offline") return Stream.empty;
      const held = yield* ArchivedIds.peek({});
      return stale(held)
        ? Stream.fromIterable(Option.toArray(AsyncResult.value(held)))
        : Stream.empty;
    }),
  );

// A subscription ends at its first failure, so each new list of sessions, which comes anew at each connection,
// asks again. Until then a failure shows nothing archived when pico/loop is off, and else what is known so far.
export const archivedIds = ArchivedIds.toLayer(
  Daemon.useSync((daemon) => () => {
    const ids = daemon.subscribe(LoopApi.actions.states, {}).pipe(
      Stream.map((states) =>
        states.filter(({ archived }) => archived).map(({ session }) => session),
      ),
      Stream.changes,
    );
    const shown = (failed: DaemonFailed) =>
      Stream.concat(
        Stream.fromEffect(
          isMissing(failed)
            ? Effect.succeed<ReadonlyArray<SessionId>>([])
            : Effect.map(ArchivedIds.peek({}), (known) =>
                AsyncResult.getOrElse(known, (): ReadonlyArray<SessionId> => []),
              ),
        ),
        Stream.never,
      );
    const ask = ids.pipe(Stream.catch(shown));
    const retry = daemon.subscribe(TranscriptApi.actions.sessions, {}).pipe(
      Stream.switchMap(() => ask),
      Stream.catch(() => Stream.never),
    );
    return Stream.merge(ids.pipe(Stream.catch(() => retry)), settledWhileAway(daemon));
  }),
);
