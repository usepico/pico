import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type { Opened, Row } from "@usepico/composer-ui/api";
import { writeMention } from "@usepico/mentions/api";
import type { SessionId } from "@usepico/transcript/api";
import { WorkspacesApi } from "@usepico/workspaces/api";
import { Daemon, Drafts, noWorkspace, UiPlugin } from "@usepico/ui/client";
import { checked } from "./items.ts";
import { stops } from "./punctuation.ts";

type Env = Daemon | Drafts;
import {
  commandFailed,
  type Item,
  MentionSource,
  type Source,
  type SourceService,
  type Where,
} from "./api.ts";

const silentFor = "10 seconds";
const retryAfter = "1 second";
const firstGroupWaits = "100 millis";
const closing = new RegExp(`^[\\s\\p{Pe}\\p{Pf}.,;:!?"'${stops}]$`, "u");

type Group =
  | { readonly _tag: "Pending" }
  | { readonly _tag: "Rows"; readonly items: ReadonlyArray<Item> }
  | { readonly _tag: "Failed"; readonly text: string };

const groupCap = 5;

// Smaller order first, a group with none after every group with one, and the hook's order among equals.
const inOrder = (sources: ReadonlyArray<Source>) =>
  sources.toSorted((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || 0);

const takesRoom = (group: Group) =>
  group._tag === "Pending" ||
  group._tag === "Failed" ||
  (group._tag === "Rows" && group.items.length > 0);

const sent = (group: Group) => (group._tag === "Rows" ? group.items.length : 0);

// A group shows its first rows while another group has rows, has not answered or failed, and all it sent when it
// is alone. Rows once drawn stay, so that the row the user has highlighted does not vanish when a group joins, but a
// count never exceeds the rows the group holds now, so that a group that shrinks while alone starts again at 5.
const shownCounts = (groups: ReadonlyArray<Group>, before: ReadonlyArray<number>) =>
  groups.map((group, at) => {
    const alone = groups.every((other, index) => index === at || !takesRoom(other));
    return Math.min(sent(group), Math.max(before[at] ?? 0, alone ? Infinity : groupCap));
  });

const pluginOf = (type: string) => type.slice(0, Math.max(0, type.lastIndexOf("/")));

const warn = (plugin: string, message: string) =>
  Effect.logWarning(`${plugin}: ${message}`).pipe(Effect.annotateLogs({ plugin }));

const warned = new Set<string>();

const warnOnce = (type: string, message: string) =>
  Effect.suspend(() => {
    if (warned.has(type)) return Effect.void;
    warned.add(type);
    return warn(pluginOf(type), message);
  });

const answers = (
  source: Source,
  service: SourceService,
  query: string,
  where: Effect.Effect<Where, UiPlugin.CommandFailed, Env>,
): Stream.Stream<Group, never, Env> =>
  Stream.suspend(() => {
    let answered = false;
    const couldNot: Group = { _tag: "Failed", text: `${source.title} could not be searched.` };
    const watchdog = Effect.sleep(silentFor).pipe(
      Effect.andThen(
        Effect.suspend(() =>
          answered
            ? Effect.void
            : warnOnce(source.type, `${source.type} has not answered after ${silentFor}`),
        ),
      ),
      Stream.fromEffect,
      Stream.drain,
    );
    const attempt = (): Stream.Stream<Group, never, Env> =>
      Stream.unwrap(Effect.map(where, (found) => service.search(query, found))).pipe(
        Stream.mapEffect((items) => {
          answered = true;
          const result = checked(items);
          if ("problem" in result)
            return Effect.as(
              warn(pluginOf(source.type), `${source.type} sent ${result.problem}`),
              couldNot,
            );
          return Effect.as(
            Effect.forEach(
              result.repeated,
              (id) =>
                warn(
                  pluginOf(source.type),
                  `${source.type} sent the id ${id} more than once, and only its first item shows`,
                ),
              { discard: true },
            ),
            { _tag: "Rows", items: result.kept } as Group,
          );
        }),
        Stream.catchCause((cause) => {
          answered = true;
          const error = Option.getOrUndefined(Cause.findErrorOption(cause));
          if (error instanceof UiPlugin.CommandFailed)
            return Stream.concat(
              Stream.make({ _tag: "Failed", text: error.message } as Group),
              Stream.unwrap(Effect.as(Effect.sleep(retryAfter), attempt())),
            );
          return Stream.fromEffect(
            Effect.as(
              warn(
                pluginOf(source.type),
                `${source.type} could not search: ${Cause.pretty(cause)}`,
              ),
              couldNot,
            ),
          );
        }),
      );
    const main = attempt().pipe(
      Stream.concat(
        Stream.suspend(() =>
          answered
            ? Stream.empty
            : Stream.fromEffect(
                Effect.as(warn(pluginOf(source.type), `${source.type} ended without an answer`), {
                  _tag: "Rows",
                  items: [],
                } as Group),
              ),
        ),
      ),
    );
    return Stream.merge(main, watchdog, { haltStrategy: "left" });
  });

type Draft = Effect.Success<ReturnType<Drafts["Service"]["of"]>>;

const resolveWhere = (session: SessionId, draft: Draft) =>
  Effect.gen(function* () {
    const daemon = yield* Daemon;
    const call = Effect.mapError(commandFailed);
    if (draft.start === null)
      return {
        session,
        started: true,
        workspace: yield* call(daemon.call(WorkspacesApi.actions.of, { session })),
      } satisfies Where;
    const chosen = draft.start.workspace;
    const workspaces =
      chosen === null || chosen === noWorkspace
        ? []
        : yield* call(daemon.call(WorkspacesApi.actions.list, {}));
    return {
      session,
      started: false,
      workspace: workspaces.find(({ id }) => id === chosen) ?? null,
    } satisfies Where;
  });

const whereLasts = 5000;
let opening: {
  readonly daemon: Daemon["Service"];
  readonly session: SessionId;
  readonly chosen: string | null | undefined;
  readonly at: number;
  readonly found: Deferred.Deferred<Where, UiPlugin.CommandFailed>;
} | null = null;

// Where the list is open, for the whole time the list stays open: each letter typed asks for new rows, and a
// daemon call for it each time would slow every letter by a round trip.
export const forgetWhere = () => {
  opening = null;
};

const whereOf = (session: SessionId): Effect.Effect<Where, UiPlugin.CommandFailed, Env> =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const context = yield* Effect.context<Env>();
    const daemon = Context.get(context, Daemon);
    const draft = yield* (yield* Drafts).of(session);
    const chosen = draft.start === null ? undefined : draft.start.workspace;
    if (
      opening === null ||
      opening.daemon !== daemon ||
      opening.session !== session ||
      opening.chosen !== chosen ||
      now - opening.at > whereLasts
    ) {
      const found = yield* Deferred.make<Where, UiPlugin.CommandFailed>();
      const mine = { daemon, session, chosen, at: now, found };
      opening = mine;
      // The call goes on when the letter that started it is replaced by the next, which asks the same.
      yield* Effect.forkDetach(
        Effect.exit(resolveWhere(session, draft)).pipe(
          Effect.tap((exit) =>
            Effect.sync(() => {
              if (Exit.isFailure(exit) && opening === mine) opening = null;
            }),
          ),
          Effect.flatMap((exit) => Deferred.done(found, exit)),
          Effect.provideContext(context),
        ),
      );
    }
    return yield* Deferred.await((opening as NonNullable<typeof opening>).found);
  });

const rowOf = (opened: Opened, source: Source, item: Item): Row => ({
  id: `${source.type} ${item.type}?${item.id}`,
  label: item.label,
  ...(item.detail === undefined ? {} : { detail: item.detail }),
  ...(item.marks === undefined || item.marks.length === 0 ? {} : { marks: item.marks }),
  group: source.title,
  text: `${writeMention({ label: item.label, type: item.type, id: item.id })}${closing.test(opened.next) ? "" : " "}`,
});

// The rows of the groups in the order of `sources`. The first list comes when every group has answered or failed, or
// 100 ms after the first group with a row, whichever is first, so that groups that answer close together reach the
// field as one list, and a key that waits for the answer does not decide on a list a slow group is still adding to.
export const rowsOf = (listed: ReadonlyArray<Source>, opened: Opened, session: SessionId) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const sources = inOrder(listed);
      const context = yield* Effect.context<never>();
      const where = whereOf(session);
      const provided = sources.map((source) =>
        Context.getOption(context, MentionSource(source.type)),
      );
      for (const [at, service] of provided.entries())
        if (Option.isNone(service) && sources[at] !== undefined)
          yield* warnOnce(
            sources[at].type,
            `${sources[at].type} is listed but no plugin provides its source`,
          );
      const searches = provided.flatMap((service, at) =>
        Option.match(service, {
          onNone: () => [],
          onSome: (found) => [
            Stream.map(answers(sources[at] as Source, found, opened.query, where), (group) => ({
              at,
              group,
            })),
          ],
        }),
      );
      const pending: ReadonlyArray<Group> = provided.map((service): Group =>
        Option.isSome(service) ? { _tag: "Pending" } : { _tag: "Rows", items: [] },
      );
      const armed = yield* Deferred.make<void>();
      type Event = { readonly at: number; readonly group: Group } | "released";
      const events = Stream.mergeAll(searches, { concurrency: "unbounded" }).pipe(
        Stream.tap(({ group }) =>
          group._tag === "Rows" && group.items.length > 0
            ? Deferred.succeed(armed, undefined)
            : Effect.void,
        ),
        Stream.map((event): Event => event),
      );
      const release = Stream.fromEffect(
        Deferred.await(armed).pipe(
          Effect.andThen(Effect.sleep(firstGroupWaits)),
          Effect.as<Event>("released"),
        ),
      );
      return Stream.merge(events, release, { haltStrategy: "left" }).pipe(
        Stream.scan(
          () => ({ groups: pending, released: false, shown: shownCounts(pending, []) }),
          (state, event) => {
            if (event === "released") return { ...state, released: true };
            const groups = state.groups.map((was, index) =>
              index === event.at ? event.group : was,
            );
            return { ...state, groups, shown: shownCounts(groups, state.shown) };
          },
        ),
        Stream.filter(
          ({ groups, released }) => released || groups.every(({ _tag }) => _tag !== "Pending"),
        ),
        Stream.map(({ groups, shown }) =>
          groups.flatMap((group, at): ReadonlyArray<Row> => {
            const source = sources[at];
            if (source === undefined) return [];
            if (group._tag === "Rows")
              return group.items.slice(0, shown[at]).map((item) => rowOf(opened, source, item));
            if (group._tag === "Failed")
              return [{ id: `${source.type}!`, label: group.text, group: source.title }];
            return [];
          }),
        ),
      );
    }),
  );
