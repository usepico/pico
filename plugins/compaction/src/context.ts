import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { type ActionFailed, Actions, type HandlerServices, type Uses } from "@usepico/kernel-api";
import { isForeign, LoopApi, LoopEntry } from "@usepico/loop/api";
import { ModelsApi } from "@usepico/models/api";
import { markerKind } from "@usepico/rewind/api";
import { Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { CompactionApi, type ContextUsage } from "./api.ts";
import { compactionKind } from "./entry.ts";
import { hiddenOn, newestCompaction, newestShown } from "./line.ts";
import { compactsAbove, triggerOf } from "./trigger.ts";

const watchedKinds: ReadonlySet<string> = new Set([
  "model-result",
  compactionKind,
  markerKind,
  "model",
]);

const read = (input: typeof TranscriptApi.actions.read.input.Type) =>
  Actions.call(TranscriptApi.actions.read, input);

const isReply = (entry: LoopEntry) =>
  !isForeign(entry) && entry.kind === "model-result" && entry.data._tag === "Reply";

const snapshot = (session: SessionId) =>
  Effect.gen(function* () {
    const on = yield* Actions.call(LoopApi.actions["plugins-on"], { session });
    const hidden = yield* hiddenOn(session);
    const marker = yield* newestCompaction(session, hidden);
    const reply = yield* newestShown(session, "model-result", hidden, isReply);
    if (marker === undefined && reply === undefined) return null;
    const entries = [marker, reply].filter((entry) => entry !== undefined);
    const used = triggerOf(entries.toSorted((a, b) => a.seq - b.seq))?.used ?? null;
    const current = yield* Actions.call(LoopApi.actions.model, { session });
    const contextWindow =
      "model" in current
        ? yield* Actions.call(ModelsApi.actions.check, { model: current.model }).pipe(
            Effect.map((checked) => checked.contextWindow),
            Effect.orElseSucceed(() => null),
          )
        : null;
    return {
      used,
      contextWindow,
      compactsAbove:
        contextWindow !== null && on.includes(CompactionApi.name)
          ? compactsAbove(contextWindow)
          : null,
    };
  });

const same = (a: ContextUsage | null, b: ContextUsage | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.used === b.used &&
    a.contextWindow === b.contextWindow &&
    a.compactsAbove === b.compactsAbove);

// The entries after a seq, or null for a session that does not exist, which follow answers with the
// failure it gives any other fault.
const followed = (session: SessionId, after: Seq) =>
  Actions.subscribe(TranscriptApi.actions.follow, { session, after }).pipe(
    Effect.catch((failed) =>
      Effect.flatMap(Actions.call(TranscriptApi.actions.session, { session }), (found) =>
        found === null ? Effect.succeed(null) : Effect.fail(failed),
      ),
    ),
  );

const appeared = (session: SessionId) =>
  Stream.unwrap(Actions.subscribe(TranscriptApi.actions.sessions, {})).pipe(
    Stream.filter((list) => list.some(({ id }) => id === session)),
    Stream.take(1),
  );

type Services =
  | HandlerServices
  | Uses<typeof LoopApi.name>
  | Uses<typeof ModelsApi.name>
  | Uses<typeof TranscriptApi.name>;

const watch = (session: SessionId): Stream.Stream<ContextUsage | null, ActionFailed, Services> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const { last } = yield* read({ session, order: "desc", limit: 1 });
      const feed = yield* followed(session, last ?? Seq.make(0));
      if (feed === null)
        return Stream.concat(
          Stream.succeed(null),
          Stream.flatMap(appeared(session), () => watch(session)),
        );
      return Stream.concat(
        Stream.fromEffect(snapshot(session)),
        feed.pipe(
          Stream.filter(({ kind }) => watchedKinds.has(kind)),
          Stream.buffer({ capacity: 1, strategy: "sliding" }),
          Stream.mapEffect(() => snapshot(session)),
        ),
      );
    }),
  );

export const contextOf = ({ session }: typeof CompactionApi.actions.context.input.Type) =>
  Effect.succeed(watch(session).pipe(Stream.changesWith(same)));
