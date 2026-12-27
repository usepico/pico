import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { CompletionApi } from "@usepico/completion/api";
import { Actions } from "@usepico/kernel-api";
import { Input, LoopApi, ModelResult, RunEnd } from "@usepico/loop/api";
import { textOf } from "@usepico/models/api";
import { ServerApi } from "@usepico/server/api";
import { type Entry, Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { newTitle, titleKind } from "./entry.ts";
import { requestText, system, titleFrom } from "./prompt.ts";
import type { Settings } from "./settings.ts";

const pageSize = 50;
const everySecond = "1 second";

const decodeInput = Schema.decodeUnknownOption(Input);
const decodeEnd = Schema.decodeUnknownOption(RunEnd);
const decodeResult = Schema.decodeUnknownOption(ModelResult);

const read = (input: typeof TranscriptApi.actions.read.input.Type) =>
  Actions.call(TranscriptApi.actions.read, input);

const kinds = (...values: [string, ...Array<string>]) =>
  ({ _tag: "In", field: "kind", values }) as const;

const isDone = ({ kind, data }: Entry) =>
  kind === "run-end" && Option.exists(decodeEnd(data), ({ _tag }) => _tag === "Done");

const isRewind = Schema.is(Schema.Struct({ input: Seq }));

// The entries pico/rewind hides: from the input a rewind entry names up to that entry.
const hiddenIn = (session: SessionId) =>
  Effect.gen(function* () {
    const ranges: Array<{ readonly from: Seq; readonly to: Seq }> = [];
    let after: Seq | undefined;
    for (;;) {
      const { entries } = yield* read({
        session,
        ...(after === undefined ? {} : { after }),
        where: kinds("rewind"),
        limit: pageSize,
      });
      for (const { seq, data } of entries)
        if (isRewind(data)) ranges.push({ from: data.input, to: seq });
      const newest = entries.at(-1);
      if (entries.length < pageSize || newest === undefined) {
        return (seq: Seq) => ranges.some(({ from, to }) => from <= seq && seq < to);
      }
      after = newest.seq;
    }
  });

type Hidden = Effect.Success<ReturnType<typeof hiddenIn>>;

// The first input that is not a notice and that no rewind hides, which is what the title is of.
const firstInput = (session: SessionId, hidden: Hidden) =>
  Effect.gen(function* () {
    let after: Seq | undefined;
    for (;;) {
      const {
        entries: [entry],
      } = yield* read({
        session,
        ...(after === undefined ? {} : { after }),
        where: kinds("input"),
        limit: 1,
      });
      if (entry === undefined) return undefined;
      after = entry.seq;
      if (hidden(entry.seq)) continue;
      const input = decodeInput(entry.data);
      if (Option.isNone(input) || input.value.notice !== true)
        return { seq: entry.seq, input: Option.getOrUndefined(input) };
    }
  });

// The text of the last reply between two seqs, which is what ends a run. It answers the input at seq
// only when its request saw that input.
const lastText = (session: SessionId, input: Seq, after: Seq, end: Seq) =>
  Effect.gen(function* () {
    const {
      entries: [last],
    } = yield* read({
      session,
      after,
      before: end,
      order: "desc",
      where: kinds("model-result"),
      limit: 1,
    });
    if (last === undefined) return undefined;
    const result = Option.getOrUndefined(decodeResult(last.data));
    if (result?._tag !== "Reply" || result.seen < input) return undefined;
    const text = textOf(result.content);
    return text.trim() === "" ? undefined : text;
  });

// The last reply of the first run after the first input that ended Done, is not hidden and answered it
// with text.
const finalReply = (session: SessionId, input: Seq, hidden: Hidden) =>
  Effect.gen(function* () {
    let previous = input;
    let page = input;
    for (;;) {
      const { entries } = yield* read({
        session,
        after: page,
        where: kinds("run-end"),
        limit: pageSize,
      });
      for (const end of entries) {
        if (isDone(end) && !hidden(end.seq)) {
          const text = yield* lastText(session, input, previous, end.seq);
          if (text !== undefined) return text;
        }
        previous = end.seq;
      }
      const newest = entries.at(-1);
      if (entries.length < pageSize || newest === undefined) return undefined;
      page = newest.seq;
    }
  });

const modelOf = (session: SessionId, settings: Settings) =>
  Effect.gen(function* () {
    if (settings.model !== undefined) return settings.model;
    const own = yield* Actions.call(LoopApi.actions.model, { session });
    return "model" in own ? own.model : undefined;
  });

// Writes the title unless the session it was written for is gone: a session made again under its id, or
// a first input a rewind hides, has another first input, and a write after a Conflict reads the session
// again.
const store = (session: SessionId, origin: Seq, title: string) =>
  Effect.gen(function* () {
    for (;;) {
      const { last } = yield* read({ session, order: "desc", limit: 1 });
      if ((yield* firstInput(session, yield* hiddenIn(session)))?.seq !== origin) return;
      const written = yield* Actions.call(TranscriptApi.actions.write, {
        session,
        entries: [newTitle(title)],
        expect: { last },
      });
      if (written._tag !== "Conflict") return;
    }
  });

const message = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : String(error);
};

// A session whose first input a client sent, with no title yet, gets one from its first exchange each
// time a run ends Done, until one is stored. inflight holds the first input of each session that has a
// request on its way, so that a second run ending meanwhile asks nothing.
const attempt = (settings: Settings, inflight: Map<SessionId, Seq>, session: SessionId) =>
  Effect.gen(function* () {
    const hidden = yield* hiddenIn(session);
    const first = yield* firstInput(session, hidden);
    const input = first?.input;
    if (first === undefined || input?.from !== ServerApi.name) return;
    if (inflight.get(session) === first.seq) return;
    inflight.set(session, first.seq);
    yield* Effect.gen(function* () {
      const {
        entries: [stored],
      } = yield* read({ session, where: kinds(titleKind), limit: 1 });
      if (stored !== undefined) return;
      const reply = yield* finalReply(session, first.seq, hidden);
      const model = yield* modelOf(session, settings);
      if (reply === undefined || model === undefined) return;
      const answer = yield* Actions.call(CompletionApi.actions.run, {
        session,
        purpose: "title",
        model,
        system: [system],
        messages: [
          {
            role: "user",
            parts: [
              {
                type: "text",
                text: requestText({ text: input.text, images: input.images?.length ?? 0 }, reply),
              },
            ],
          },
        ],
      });
      if (answer._tag === "NoSession") return;
      if (answer._tag === "Error")
        return yield* Effect.logWarning(
          `pico/titles could not title session ${session}: ${answer.error.message}`,
        );
      const title = titleFrom(textOf(answer.content));
      if (title === null)
        return yield* Effect.logWarning(
          `pico/titles could not title session ${session}: the model wrote no title`,
        );
      yield* store(session, first.seq, title);
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (inflight.get(session) === first.seq) inflight.delete(session);
        }),
      ),
    );
  }).pipe(
    Effect.catchCauseIf(
      (cause) => !Cause.hasInterruptsOnly(cause),
      (cause) =>
        Effect.logWarning(`pico/titles could not title session ${session}: ${message(cause)}`),
    ),
  );

// Follows the transcript for as long as pico runs, whatever fails, and gives each run that ends Done its
// own fiber, so that no request delays another session or a run.
export const asking = (settings: Settings, scope: Scope.Scope) => {
  const inflight = new Map<SessionId, Seq>();
  const round = Effect.gen(function* () {
    const tail = yield* Actions.subscribe(TranscriptApi.actions.tail, {});
    yield* tail.pipe(
      Stream.filter(isDone),
      Stream.runForEach(({ session }) =>
        Effect.forkIn(attempt(settings, inflight, session), scope),
      ),
    );
  }).pipe(Effect.scoped);
  return round.pipe(
    Effect.catchCauseIf(
      (cause) => !Cause.hasInterruptsOnly(cause),
      (cause) => Effect.logError(`pico/titles stopped following the transcript: ${message(cause)}`),
    ),
    Effect.andThen(Effect.sleep(everySecond)),
    Effect.forever,
  );
};
