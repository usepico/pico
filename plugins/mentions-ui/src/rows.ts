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
import { Daemon, Drafts, UiPlugin } from "@usepico/ui/client";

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
const closing = /^[\s\p{Pe}\p{Pf}.,;:!?\u3001\u3002\uFF0C\uFF1B\uFF1A\uFF01\uFF1F"']$/u;

type Group =
  | { readonly _tag: "Pending" }
  | { readonly _tag: "Rows"; readonly items: ReadonlyArray<Item> }
  | { readonly _tag: "Failed"; readonly text: string };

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

const marksFit = (label: string, marks: unknown) => {
  if (!Array.isArray(marks)) return false;
  let end = 0;
  for (const mark of marks as ReadonlyArray<unknown>) {
    if (!Array.isArray(mark)) return false;
    const [from, to] = mark as ReadonlyArray<unknown>;
    if (!Number.isInteger(from) || !Number.isInteger(to)) return false;
    if (
      (from as number) < end ||
      (from as number) >= (to as number) ||
      (to as number) > label.length
    )
      return false;
    end = to as number;
  }
  return true;
};

const checked = (items: ReadonlyArray<Item>) => {
  const seen = new Set<string>();
  const kept: Array<Item> = [];
  const repeated: Array<string> = [];
  for (const item of items) {
    const { type, id, label, detail, marks } = (item ?? {}) as Partial<Item>;
    if (
      typeof type !== "string" ||
      type === "" ||
      typeof id !== "string" ||
      id === "" ||
      typeof label !== "string" ||
      (detail !== undefined && typeof detail !== "string") ||
      (marks !== undefined && !marksFit(label, marks))
    )
      return { problem: "an item is not { type, id, label, detail?, marks? }" } as const;
    const key = `${type}\u0000${id}`;
    if (seen.has(key)) repeated.push(id);
    else {
      seen.add(key);
      kept.push(item);
    }
  }
  return { kept, repeated } as const;
};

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

const resolveWhere = (session: SessionId) =>
  Effect.gen(function* () {
    const daemon = yield* Daemon;
    const draft = yield* (yield* Drafts).of(session);
    const call = Effect.mapError(commandFailed);
    if (draft.start === null)
      return {
        session,
        started: true,
        workspace: yield* call(daemon.call(WorkspacesApi.actions.of, { session })),
      } satisfies Where;
    const chosen = draft.start.workspace;
    const workspaces =
      chosen === null ? [] : yield* call(daemon.call(WorkspacesApi.actions.list, {}));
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
    if (
      opening === null ||
      opening.daemon !== daemon ||
      opening.session !== session ||
      now - opening.at > whereLasts
    ) {
      const found = yield* Deferred.make<Where, UiPlugin.CommandFailed>();
      const mine = { daemon, session, at: now, found };
      opening = mine;
      // The call goes on when the letter that started it is replaced by the next, which asks the same.
      yield* Effect.forkDetach(
        Effect.exit(resolveWhere(session)).pipe(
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

const rowOf = (opened: Opened, title: string, item: Item): Row => ({
  id: `${item.type}?${item.id}`,
  label: item.label,
  ...(item.detail === undefined ? {} : { detail: item.detail }),
  ...(item.marks === undefined || item.marks.length === 0 ? {} : { marks: item.marks }),
  group: title,
  text: `${writeMention({ label: item.label, type: item.type, id: item.id })}${closing.test(opened.next) ? "" : " "}`,
});

// The rows of the groups in the order of `sources`. Nothing is sent until a group has a row that can be chosen or every
// group has answered or failed, so that a key which waits for the answer does not decide on a list a slow group is
// still adding to.
export const rowsOf = (sources: ReadonlyArray<Source>, opened: Opened, session: SessionId) =>
  Stream.unwrap(
    Effect.gen(function* () {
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
      return Stream.mergeAll(searches, { concurrency: "unbounded" }).pipe(
        Stream.scan(
          () => pending,
          (state, { at, group }) => state.map((was, index) => (index === at ? group : was)),
        ),
        Stream.filter(
          (state) =>
            state.every(({ _tag }) => _tag !== "Pending") ||
            state.some((group) => group._tag === "Rows" && group.items.length > 0),
        ),
        Stream.map((state) =>
          state.flatMap((group, at): ReadonlyArray<Row> => {
            const source = sources[at];
            if (source === undefined) return [];
            if (group._tag === "Rows")
              return group.items.map((item) => rowOf(opened, source.title, item));
            if (group._tag === "Failed")
              return [{ id: `${source.type}!`, label: group.text, group: source.title }];
            return [];
          }),
        ),
      );
    }),
  );
