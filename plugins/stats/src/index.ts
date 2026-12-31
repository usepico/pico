import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import {
  ActionFailed,
  type ActionName,
  Actions,
  type HandlerServices,
  Hooks,
  Kernel,
  KernelApi,
  Paths,
  Plugin,
  PluginName,
  type Uses,
} from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { InputRecord, type Kind, RequestRecord, RunRecord, StatsApi, ToolRecord } from "./api.ts";
import { dayLabeler, rowsOf } from "./rows.ts";
import { openStore, type Pair, type Store } from "./store.ts";

interface Unread {
  readonly source: PluginName;
  readonly message: string;
}

interface Watch {
  dirty: boolean;
  pairs: ReadonlyArray<Pair>;
}

type ListenServices = HandlerServices | Uses<typeof TranscriptApi.name>;

const passes = 3;
const transcriptPair: Pair = { source: TranscriptApi.name, kind: "session" };

const sourceOf = (action: ActionName) => PluginName.make(action.split("/").slice(0, 2).join("/"));

const decoders = {
  input: Schema.decodeUnknownResult(Schema.Array(InputRecord)),
  run: Schema.decodeUnknownResult(Schema.Array(RunRecord)),
  request: Schema.decodeUnknownResult(Schema.Array(RequestRecord)),
  tool: Schema.decodeUnknownResult(Schema.Array(ToolRecord)),
};

const decodeChildren = Schema.decodeUnknownOption(
  Schema.Array(Schema.Struct({ parent: SessionId, child: SessionId })),
);
const decodeWrite = Schema.decodeUnknownOption(Schema.Struct({ session: SessionId }));

const pullFrom = (store: Store, kind: Kind, action: ActionName) =>
  Effect.gen(function* () {
    const source = sourceOf(action);
    for (;;) {
      const outcome = yield* Kernel.call(action, {
        after: yield* Effect.orDie(store.position(source, kind)),
      });
      if (outcome._tag === "Failure") return { source, message: outcome.message };
      const records = decoders[kind](outcome.output);
      if (records._tag === "Failure")
        return { source, message: `${action} answered something that is not ${kind} records` };
      if (records.success.length === 0) return undefined;
      const added = yield* Effect.orDie(store.add(source, kind, records.success));
      if (added === 0)
        return { source, message: `${action} answered only records it had answered before` };
    }
  });

const parentsNow = Effect.scoped(
  Kernel.subscribe("pico/sessions/children", {}).pipe(
    Effect.flatMap((children) => Stream.runHead(children)),
    Effect.map((head) =>
      Option.flatMap(head, decodeChildren).pipe(
        Option.map((pairs) => new Map(pairs.map(({ child, parent }) => [child, parent]))),
      ),
    ),
    Effect.catchTag("ActionFailed", () => Effect.succeedNone),
  ),
);

export const stats = Plugin.define(StatsApi, {
  requires: [KernelApi, LoopApi, TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      const store = yield* openStore(yield* Paths.data);
      const reading = yield* Semaphore.make(1);
      const watches = new Map<SessionId, Watch>();

      const syncSessions = Effect.gen(function* () {
        const live = yield* Actions.call(TranscriptApi.actions.list, {});
        const parents = yield* parentsNow;
        yield* Effect.orDie(
          store.sessions(
            live.map(({ id, cwd }) => ({
              id,
              cwd,
              parent: Option.getOrUndefined(parents)?.get(id) ?? null,
            })),
            Option.isSome(parents),
          ),
        );
      });

      const syncDeletions = Effect.gen(function* () {
        const deleted = yield* Actions.call(TranscriptApi.actions["deleted-sessions"], {});
        const clean = new Map(
          [...watches].flatMap(([session, { dirty, pairs }]) =>
            dirty ? [] : [[session, pairs] as const],
          ),
        );
        yield* store.deletions(deleted, clean);
        for (const { id } of deleted) watches.delete(id);
      });

      const listSources = Effect.gen(function* () {
        const listed = yield* Hooks.run(StatsApi.hooks.sources, [], { plugins: "all" });
        const sources = [
          ...new Map(listed.map((item) => [`${item.kind} ${item.action}`, item])).values(),
        ];
        const pairs = [
          ...new Map(
            [
              ...sources.map(({ kind, action }): Pair => ({ source: sourceOf(action), kind })),
              transcriptPair,
            ].map((pair) => [`${pair.source} ${pair.kind}`, pair]),
          ).values(),
        ];
        yield* Effect.orDie(store.known(pairs));
        return { sources, pairs };
      });

      const pull = reading
        .withPermit(
          Effect.gen(function* () {
            const { sources, pairs } = yield* listSources;
            const unread: Array<Unread> = [];
            for (const { kind, action } of sources) {
              const failed = yield* pullFrom(store, kind, action);
              if (failed !== undefined) unread.push(failed);
            }
            yield* syncSessions;
            yield* syncDeletions.pipe(Effect.catchTag("SqlError", Effect.die));
            return { unread, pairs };
          }),
        )
        .pipe(Effect.catchTag("HookFailed", (failed) => ActionFailed.failed(failed.message)));

      const lastOf = (session: SessionId) =>
        Effect.map(
          Actions.call(TranscriptApi.actions.read, { session, order: "desc", limit: 1 }),
          ({ last }) => last,
        );

      yield* Hooks.on(
        KernelApi.hooks["action-call"],
        (value) => {
          if (watches.size > 0 && value.call.action === TranscriptApi.actions.write.name) {
            const written =
              value.decision._tag === "Continue"
                ? decodeWrite(value.decision.input)
                : Option.none();
            const watch = Option.isSome(written) ? watches.get(written.value.session) : undefined;
            if (watch !== undefined) watch.dirty = true;
          }
          return Effect.succeed(value);
        },
        { stage: "final" },
      );

      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (deleted) =>
          Effect.gen(function* () {
            const { session } = deleted;
            for (let pass = 0; pass < passes; pass++) {
              const watch: Watch = { dirty: false, pairs: [] };
              watches.set(session, watch);
              const before = yield* lastOf(session);
              const { unread, pairs } = yield* pull;
              if (unread.length > 0) {
                watches.delete(session);
                return yield* ActionFailed.failed(
                  `stats was not read from ${unread.map(({ source, message }) => `${source}: ${message}`).join("; ")}`,
                );
              }
              if (!watch.dirty && (yield* lastOf(session)) === before) {
                watch.pairs = pairs;
                return deleted;
              }
            }
            watches.delete(session);
            return deleted;
          }),
        { stage: "final", timeout: Duration.minutes(2) },
      );

      const scope = yield* Scope.Scope;
      const listen = Effect.scoped(
        Effect.flatMap(Actions.subscribe(TranscriptApi.actions.sessions, {}), (sessions) =>
          Stream.runForEach(sessions, () => syncDeletions),
        ),
      ).pipe(
        Effect.tapError((error) =>
          Effect.logWarning(
            "pico/stats stopped watching for deleted sessions; it starts again in a second",
            error,
          ),
        ),
        Effect.retry(Schedule.spaced(Duration.seconds(1))),
      );
      yield* Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.gen(function* () {
            yield* listSources.pipe(
              Effect.catchTag("HookFailed", (failed) =>
                Effect.logWarning("pico/stats could not list its sources at start", failed.message),
              ),
            );
            const services = yield* Effect.context<ListenServices>();
            yield* Effect.forkIn(Effect.provideContext(listen, services), scope);
          }),
        { stage: "extend" },
      );

      return {
        report: {
          run: ({ from, to, by = [], timeZone = "UTC", session }) =>
            Effect.gen(function* () {
              if (from !== undefined && to !== undefined && from > to)
                return yield* ActionFailed.failed(`from ${from} is after to ${to}`);
              const dayOf = yield* Effect.try({
                try: () => dayLabeler(timeZone),
                catch: () => ActionFailed.failed(`${timeZone} is not a time zone name`),
              });
              const { unread } = yield* pull;
              const groups = new Set(by);
              const sums = yield* Effect.orDie(store.sums({ from, to, groups, session }));
              return { rows: rowsOf(sums, groups, dayOf), failed: unread };
            }),
        },
      };
    }),
});

export default stats;
