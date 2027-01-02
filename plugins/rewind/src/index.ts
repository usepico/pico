import * as Effect from "effect/Effect";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { isForeign, type InputId, LoopApi, type LoopEntry } from "@usepico/loop/api";
import { type Entry, Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { RewindApi } from "./api.ts";
import {
  hiddenFrom,
  isMarker,
  isNotice,
  marker,
  markerKind,
  rangesOf,
  visibilityOf,
} from "./hidden.ts";

const kinds = (values: readonly [string, ...Array<string>]) =>
  ({ _tag: "In", field: "kind", values }) as const;

const read = (input: typeof TranscriptApi.actions.read.input.Type) =>
  Actions.call(TranscriptApi.actions.read, input);

const markersOf = (session: SessionId) =>
  Effect.gen(function* () {
    const markers: Array<Entry> = [];
    while (true) {
      const after = markers.at(-1)?.seq;
      const page = yield* read({
        session,
        where: kinds([markerKind]),
        ...(after === undefined ? {} : { after }),
      });
      if (page.entries.length === 0) return markers;
      markers.push(...page.entries);
    }
  });

const startTakenBack =
  "This work started in a part of the conversation that the user took back, so its start is not shown above.";

const filesMayDiffer =
  "The conversation went back to an earlier point. Files are not restored with it, so they may have changed in another version of the conversation. Read a file again before you rely on what this conversation says about it.";

const withLines = (entry: LoopEntry, lines: ReadonlyArray<string>): LoopEntry =>
  !isForeign(entry) && entry.kind === "input" && lines.length > 0
    ? { ...entry, data: { ...entry.data, text: `${lines.join("\n")}\n${entry.data.text}` } }
    : entry;

const keyOf = (id: InputId) => `${markerKind}:${id}`;

const isPlace = (session: SessionId, after: Seq, open: boolean) =>
  Effect.gen(function* () {
    const {
      entries: [found],
    } = yield* read({
      session,
      ...(after === 0 ? {} : { after: Seq.make(after - 1) }),
      limit: 1,
    });
    if (found?.seq !== after) return false;
    const {
      entries: [next],
    } = yield* read({ session, after, limit: 1 });
    if (next === undefined) return !open;
    return next.kind === markerKind || (next.kind === "input" && !isNotice(next.data));
  });

const rewindTo = (session: SessionId, id: InputId, after: Seq) =>
  Effect.gen(function* () {
    while (true) {
      if ((yield* Actions.call(TranscriptApi.actions.session, { session })) === null)
        return { _tag: "NoSession" } as const;
      const {
        entries: [mark],
        last,
      } = yield* read({ session, where: kinds(["run-start", "run-end"]), order: "desc", limit: 1 });
      const done = (yield* markersOf(session)).find(({ key }) => key === keyOf(id));
      if (done !== undefined) return { _tag: "Duplicate", seq: done.seq } as const;
      const open = mark?.kind === "run-start";
      if (!(yield* isPlace(session, after, open))) return { _tag: "NotAPlace" } as const;
      if (open) return { _tag: "Busy" } as const;
      const written = yield* Actions.call(TranscriptApi.actions.write, {
        session,
        entries: [{ ...marker(after), key: keyOf(id) }],
        expect: { last },
      });
      if (written._tag === "Conflict") continue;
      if (written._tag === "NoSession") return written;
      if (written._tag === "Duplicate") return { _tag: "Duplicate", seq: written.seq } as const;
      const [seq] = written.seqs;
      if (seq === undefined) return yield* Effect.die("the transcript wrote no rewind entry");
      return { _tag: "Rewound", seq } as const;
    }
  });

// The inputs that carry the line about files: the first input of the conversation after each rewind
// that brings back an input the line just before it had left out. That input is the newest one, a job
// report included, at or before the rewind's place that the line ending there holds.
const filesLineInputs = (
  entries: ReadonlyArray<LoopEntry>,
  ranges: ReturnType<typeof rangesOf>,
) => {
  const brings = (entry: LoopEntry) => {
    if (entry.kind !== markerKind || !isMarker(entry.data)) return false;
    const { after } = entry.data;
    const earlier = entries.filter(({ seq }) => seq < entry.seq);
    const toPlace = rangesOf(earlier, after);
    const input = earlier.findLast(
      ({ seq, kind }) => kind === "input" && seq <= after && hiddenFrom(toPlace, seq) === undefined,
    );
    return input !== undefined && hiddenFrom(rangesOf(earlier), input.seq) !== undefined;
  };
  const carrying = new Set<Seq>();
  let waiting = false;
  for (const entry of entries) {
    if (visibilityOf(ranges, entry) === "hidden") continue;
    if (brings(entry)) waiting = true;
    else if (waiting && entry.kind === "input") {
      carrying.add(entry.seq);
      waiting = false;
    }
  }
  return carrying;
};

// The entries a model request holds: those the conversation shows, each with the lines that tell the model
// where the conversation went back. The rewind entries stay.
export const requestEntries = (entries: ReadonlyArray<LoopEntry>): ReadonlyArray<LoopEntry> => {
  const ranges = rangesOf(entries);
  const carrying = filesLineInputs(entries, ranges);
  return entries.flatMap((entry) => {
    const visibility = visibilityOf(ranges, entry);
    if (visibility === "hidden") return [];
    return [
      withLines(entry, [
        ...(carrying.has(entry.seq) ? [filesMayDiffer] : []),
        ...(visibility === "start-taken-back" ? [startTakenBack] : []),
      ]),
    ];
  });
};

export const rewind = Plugin.define(RewindApi, {
  requires: [TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) => Effect.succeed({ ...request, entries: requestEntries(request.entries) }),
        { stage: "init" },
      );
      return { to: { run: ({ session, id, after }) => rewindTo(session, id, after) } };
    }),
});

export default rewind;
