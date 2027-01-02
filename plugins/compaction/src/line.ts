import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Actions } from "@usepico/kernel-api";
import { LoopApi, LoopEntry } from "@usepico/loop/api";
import { hiddenFrom, markerKind, rangesOf, RewindApi } from "@usepico/rewind/api";
import { type Entry, Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { Compaction, compactionKind } from "./entry.ts";

const isCompaction = Schema.is(Compaction);
const decodeEntry = Schema.decodeUnknownOption(LoopEntry);

const read = (input: typeof TranscriptApi.actions.read.input.Type) =>
  Actions.call(TranscriptApi.actions.read, input);

export const rewindsOf = (session: SessionId) =>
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
export const newestShown = (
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

// Where the session's conversation leaves entries out, as a function of a seq: nothing when
// pico/rewind is off for the session.
export const hiddenOn = (session: SessionId) =>
  Effect.gen(function* () {
    const on = yield* Actions.call(LoopApi.actions["plugins-on"], { session });
    const ranges = on.includes(RewindApi.name) ? rangesOf(yield* rewindsOf(session)) : [];
    return (seq: Seq) => hiddenFrom(ranges, seq);
  });

// The newest compaction of the conversation, which leaves out the compactions of other versions.
export const newestCompaction = (session: SessionId, hidden: (seq: Seq) => Seq | undefined) =>
  newestShown(
    session,
    compactionKind,
    hidden,
    (entry) => entry.kind === compactionKind && isCompaction(entry.data),
  );
