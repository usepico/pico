import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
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

// Whether pico is known to be away. A restored list is `waiting` until pico sends the first list, and a window
// that starts while pico is away gets none, so a call that fails with Offline, made when the list has not come
// after a moment, says so. The saved list then shows, and it is never sent again through the list itself.
export class PicoAway extends Query.StreamService<PicoAway>()("pico/conversation-ui/PicoAway", {
  success: Schema.Boolean,
}) {}

const away = (daemon: typeof Daemon.Service) =>
  Stream.unwrap(
    Effect.gen(function* () {
      yield* Effect.sleep(awayAfter);
      const held = yield* ArchivedIds.peek({});
      if (!AsyncResult.isWaiting(held) || Option.isNone(AsyncResult.value(held)))
        return Stream.never;
      const probe = yield* Effect.result(daemon.call(WorkspacesApi.actions.list, {}));
      return probe._tag === "Failure" && probe.failure._tag === "Offline"
        ? Stream.concat(Stream.succeed(true), Stream.never)
        : Stream.never;
    }),
  );

type State = (typeof LoopApi.actions.states.output.Type)[number];

// The sessions whose state has the flag. A subscription ends at its first failure, so each new list of
// sessions, which comes anew at each connection, asks again. A failure shows none when pico/loop is off, and
// else leaves the list as it is.
export const sessionsWith = (daemon: typeof Daemon.Service, flag: (state: State) => boolean) => {
  const ids = daemon.subscribe(LoopApi.actions.states, {}).pipe(
    Stream.map((states) => states.filter(flag).map(({ session }) => session)),
    Stream.changes,
  );
  const shown = (failed: DaemonFailed) =>
    isMissing(failed)
      ? Stream.concat(Stream.succeed<ReadonlyArray<SessionId>>([]), Stream.never)
      : Stream.never;
  const ask = ids.pipe(Stream.catch(shown));
  const retry = daemon.subscribe(TranscriptApi.actions.sessions, {}).pipe(
    Stream.switchMap(() => ask),
    Stream.catch(() => Stream.never),
  );
  return ids.pipe(Stream.catch(() => retry));
};

export const archivedIds = Layer.merge(
  PicoAway.toLayer(Daemon.useSync((daemon) => () => away(daemon))),
  ArchivedIds.toLayer(
    Daemon.useSync((daemon) => () => sessionsWith(daemon, ({ archived }) => archived)),
  ),
);
