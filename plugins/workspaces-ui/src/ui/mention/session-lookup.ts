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

const ArchivedList = Schema.Array(
  Schema.Struct({
    id: SessionId,
    label: Schema.String,
    detail: Schema.String,
    draft: Schema.Boolean,
  }),
);

// Kept for two seconds after the search box stops reading it, so that typing the next letter reuses the
// subscriptions to the archived workspaces and keeps the rows.
class Archived extends Query.StreamService<Archived>()("pico/workspaces-ui/Archived", {
  success: ArchivedList,
  idleTimeToLive: "2 seconds",
}) {}

// Null while pico fails the list, which is asked again after a second, as the search box does for a source that
// fails.
export const closedWorkspaces = (
  daemon: typeof Daemon.Service,
): Stream.Stream<ReadonlyArray<ClosedWorkspace> | null> =>
  daemon.subscribe(WorkspacesApi.actions.watch, { archived: true }).pipe(
    Stream.switchMap((each) =>
      each.length === 0
        ? Stream.succeed<ReadonlyArray<ClosedWorkspace>>([])
        : Stream.zipLatestAll(
            ...each.map(({ id, name }) =>
              daemon
                .subscribe(WorkspacesApi.actions.sessions, { workspace: id })
                .pipe(Stream.map((sessions) => ({ name, sessions }))),
            ),
          ),
    ),
    Stream.map((each): ReadonlyArray<ClosedWorkspace> | null => each),
    Stream.catch(() =>
      Stream.concat(
        Stream.succeed(null),
        Stream.unwrap(Effect.as(Effect.sleep("1 second"), closedWorkspaces(daemon))),
      ),
    ),
  );

// The archived root sessions, newest used first, with the name of their workspace, as Mod+K lists them after
// the others. They come once pico has listed the archived workspaces. A failure of that list leaves out the
// sessions it would place, and a list that has not come holds back only these sessions.
export const archived = Archived.toLayer(
  Daemon.useSync((daemon) => () => {
    return Stream.zipLatestAll(
      Lists.changes({}).pipe(Stream.flatMap(valueOf)),
      States.changes({}).pipe(
        Stream.flatMap(valueOf),
        Stream.map(({ archived }) => new Set(archived)),
      ),
      Used.changes({}).pipe(Stream.flatMap(valueOf)),
      closedWorkspaces(daemon),
    ).pipe(
      Stream.map(([lists, ids, uses, workspaces]) =>
        sessionRows(archivedGroups(ids, lists, workspaces), uses),
      ),
      Stream.catch(() => Stream.concat(Stream.succeed([]), Stream.never)),
    );
  }),
);

// The rows the entry held when a search began, so that rows already loaded stay while the next letter reads it,
// and then each list it sends.
export const archivedSessions = Stream.unwrap(
  Effect.map(Archived.peek({}), (known) =>
    Stream.prepend(Archived.changes({}).pipe(Stream.flatMap(valueOf)), [
      AsyncResult.getOrElse(known, (): typeof ArchivedList.Type => []),
    ]),
  ),
);
