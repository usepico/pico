import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { type ActionFailed, Actions, type HandlerServices, type Uses } from "@usepico/kernel-api";
import { isForeign, LoopApi, LoopEntry } from "@usepico/loop/api";
import { ModelsApi } from "@usepico/models/api";
import { hiddenFrom, markerKind, rangesOf, RewindApi } from "@usepico/rewind/api";
import { type Entry, Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { CompactionApi, type ContextUsage } from "./api.ts";
import { Compaction, compactionKind } from "./entry.ts";
import { compactsAbove, triggerOf } from "./trigger.ts";

const isCompaction = Schema.is(Compaction);
const decodeEntry = Schema.decodeUnknownOption(LoopEntry);

const watchedKinds: ReadonlySet<string> = new Set([
  "model-result",
  compactionKind,
  markerKind,
  "model",
]);

const read = (input: typeof TranscriptApi.actions.read.input.Type) =>
  Actions.call(TranscriptApi.actions.read, input);

const rewindsOf = (session: SessionId) =>
  Effect.gen(function* () {
    const marks: Array<Entry> = [];
    while (true) {
      const from = marks.at(-1)?.seq;
      const { entries } = yield* read({
        session,
        where: { _tag: "In", field: "kind", values: [markerKind] },
        ...(from === undefined ? {} : { after: from }),
      });
      if (entries.length === 0) return marks;
      marks.push(...entries);
    }
  });

// The newest entry of the kind that no rewind hides and that pick takes. It reads one entry at a time
// since a model result holds its whole reply, and skips a hidden range with one read by continuing
// below the range's start.
const newestShown = (
  session: SessionId,
  kind: string,
  hiddenFrom: (seq: Seq) => Seq | undefined,
  pick: (entry: LoopEntry) => boolean,
) =>
  Effect.gen(function* () {
    let before: Seq | undefined;
    while (true) {
      const { entries } = yield* read({
        session,
        where: { _tag: "In", field: "kind", values: [kind] },
        order: "desc",
        limit: 1,
        ...(before === undefined ? {} : { before }),
      });
      const entry = entries[0];
      if (entry === undefined) return undefined;
      const from = hiddenFrom(entry.seq);
      if (from === undefined) {
        const decoded = decodeEntry(entry);
        if (Option.isSome(decoded) && pick(decoded.value)) return decoded.value;
      }
      before = from ?? entry.seq;
    }
  });

const isReply = (entry: LoopEntry) =>
  !isForeign(entry) && entry.kind === "model-result" && entry.data._tag === "Reply";

const snapshot = (session: SessionId) =>
  Effect.gen(function* () {
    const on = yield* Actions.call(LoopApi.actions["plugins-on"], { session });
    const ranges = on.includes(RewindApi.name) ? rangesOf(yield* rewindsOf(session)) : [];
    const hidden = (seq: Seq) => hiddenFrom(ranges, seq);
    const marker = yield* newestShown(
      session,
      compactionKind,
      hidden,
      (entry) => entry.kind === compactionKind && isCompaction(entry.data),
    );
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
