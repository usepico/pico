import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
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

const checked = (items: ReadonlyArray<Item>) => {
  const seen = new Set<string>();
  const kept: Array<Item> = [];
  const repeated: Array<string> = [];
  for (const item of items) {
    const { type, id, label, detail } = (item ?? {}) as Partial<Item>;
    if (
      typeof type !== "string" ||
      type === "" ||
      typeof id !== "string" ||
      id === "" ||
      typeof label !== "string" ||
      (detail !== undefined && typeof detail !== "string")
    )
      return { problem: "an item is not { type, id, label, detail? }" } as const;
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

const whereOf = (session: SessionId) =>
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

const rowOf = (opened: Opened, title: string, item: Item): Row => ({
  id: `${item.type}?${item.id}`,
  label: item.label,
  ...(item.detail === undefined ? {} : { detail: item.detail }),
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
      let found: Where | undefined;
      const where = Effect.suspend(() =>
        found === undefined
          ? Effect.tap(whereOf(session), (now) => Effect.sync(() => void (found = now)))
          : Effect.succeed(found),
      );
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
