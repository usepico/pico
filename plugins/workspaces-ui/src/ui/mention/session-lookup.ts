import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { LoopApi } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { WorkspacesApi } from "@usepico/workspaces/api";
import { Daemon, UiPlugin } from "@usepico/ui/client";
import { archivedGroups, type ClosedWorkspace, sessionRows } from "../../palette.ts";
import { treeOf } from "../../tree.ts";
import { DraftRows, Lists } from "../draft-rows.ts";
import { States, withoutArchived } from "../times/states.ts";

const Uses = Schema.Array(
  Schema.Struct({ session: SessionId, running: Schema.Boolean, end: Schema.NullOr(Schema.Int) }),
);

const usedWithin = "150 millis";
const notConnected = "pico is not connected.";
const awayAfter = "100 millis";

// A query that was never answered sends nothing while pico is away, so a window that starts then and holds
// no list would wait for ever. A call, made when the list has not come after a moment, says at once that
// pico is not there.
export const awayWithout = <R>(
  peek: Effect.Effect<AsyncResult.AsyncResult<unknown, unknown>, never, R>,
) =>
  Stream.unwrap(
    Effect.flatMap(
      Effect.andThen(Effect.sleep(awayAfter), peek),
      (held): Effect.Effect<Stream.Stream<never, UiPlugin.CommandFailed>, never, Daemon | R> =>
        Option.isSome(AsyncResult.value(held))
          ? Effect.succeed(Stream.empty)
          : Effect.flatMap(Daemon, (daemon) =>
              Effect.zipWith(
                Effect.result(daemon.call(WorkspacesApi.actions.list, {})),
                peek,
                (probe, now) =>
                  Result.isFailure(probe) &&
                  probe.failure._tag === "Offline" &&
                  !Option.isSome(AsyncResult.value(now))
                    ? Stream.fail(new UiPlugin.CommandFailed({ message: notConnected }))
                    : Stream.empty,
              ),
            ),
    ),
  );

class Used extends Query.StreamService<Used>()("pico/workspaces-ui/Used", {
  success: Uses,
  idleTimeToLive: "2 seconds",
}) {}

export const used = Used.toLayer(
  Daemon.useSync((daemon) => () => {
    const uses = daemon
      .subscribe(LoopApi.actions.states, {})
      .pipe(
        Stream.map((states): typeof Uses.Type =>
          states.map(({ session, running, end }) => ({ session, running, end: end?.seq ?? null })),
        ),
      );
    const answering = Stream.concat(
      Stream.catch(uses, () => Stream.succeed<typeof Uses.Type>([])),
      Stream.never,
    );
    return Stream.race(
      answering,
      Stream.concat(
        Stream.fromEffect(Effect.as(Effect.sleep(usedWithin), [] as typeof Uses.Type)),
        answering,
      ),
    );
  }),
);

export const valueOf = <A, E extends string>(result: AsyncResult.AsyncResult<A, E>) =>
  Option.match(AsyncResult.value(result), {
    onNone: () =>
      Option.match(AsyncResult.error(result), {
        onNone: () => Stream.empty,
        onSome: (message) => Stream.fail(new UiPlugin.CommandFailed({ message })),
      }),
    onSome: Stream.succeed,
  });

// The sessions a window can open, newest used first, as Mod+K and the @ list both read them: the lists, the drafts,
// what is archived and what the loops did, until pico answers for the lists or says it is away.
export const listedSessions = Stream.merge(
  Stream.zipLatestAll(
    Lists.changes({}).pipe(Stream.flatMap(valueOf)),
    DraftRows.changes({}).pipe(Stream.flatMap(valueOf)),
    States.changes({}).pipe(
      Stream.flatMap(valueOf),
      Stream.map(({ archived }) => archived),
    ),
    Used.changes({}).pipe(Stream.flatMap(valueOf)),
  ),
  awayWithout(Lists.peek({})),
).pipe(
  Stream.map(([lists, drafts, archived, uses]) =>
    sessionRows(withoutArchived(treeOf(lists, drafts), new Set(archived)), uses),
  ),
);

const closedWorkspaces = Stream.unwrap(
  Effect.map(Daemon, (daemon) =>
    daemon.subscribe(WorkspacesApi.actions.watch, { archived: true }).pipe(
      Stream.switchMap((closed) =>
        closed.length === 0
          ? Stream.succeed<ReadonlyArray<ClosedWorkspace>>([])
          : Stream.zipLatestAll(
              ...closed.map(({ id, name }) =>
                daemon
                  .subscribe(WorkspacesApi.actions.sessions, { workspace: id })
                  .pipe(Stream.map((sessions) => ({ name, sessions }))),
              ),
            ),
      ),
      Stream.map((closed): ReadonlyArray<ClosedWorkspace> | null => closed),
      Stream.catch(() => Stream.concat(Stream.succeed(null), Stream.never)),
    ),
  ),
);

// The archived root sessions, newest used first, with the name of their workspace, as Mod+K lists them after
// the others. They come once pico has listed the archived workspaces, and a failure of that list leaves out
// the sessions it would place. A slow list holds back only these sessions: Mod+K starts from [] for them.
export const archivedSessions = Stream.zipLatestAll(
  Lists.changes({}).pipe(Stream.flatMap(valueOf)),
  States.changes({}).pipe(
    Stream.flatMap(valueOf),
    Stream.map(({ archived }) => new Set(archived)),
  ),
  Used.changes({}).pipe(Stream.flatMap(valueOf)),
  closedWorkspaces,
).pipe(
  Stream.map(([lists, archived, uses, closed]) =>
    sessionRows(archivedGroups(archived, lists, closed), uses),
  ),
  Stream.catch(() => Stream.concat(Stream.succeed([]), Stream.never)),
);
