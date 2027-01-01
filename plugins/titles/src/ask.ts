import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { CompletionApi } from "@usepico/completion/api";
import { Actions } from "@usepico/kernel-api";
import { Input, LoopApi, ModelResult, RunEnd } from "@usepico/loop/api";
import { textOf } from "@usepico/models/api";
import { hiddenFrom, markerKind, rangesOf } from "@usepico/rewind/api";
import { ServerApi } from "@usepico/server/api";
import { Setting } from "@usepico/settings/api";
import { type Entry, Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { newTitle, titleKind } from "./entry.ts";
import { requestText, system, titleFrom } from "./prompt.ts";
import { titleModel } from "./settings.ts";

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

const hiddenIn = (session: SessionId) =>
  Effect.gen(function* () {
    const rewinds: Array<Entry> = [];
    let after: Seq | undefined;
    for (;;) {
      const { entries } = yield* read({
        session,
        ...(after === undefined ? {} : { after }),
        where: kinds(markerKind),
        limit: pageSize,
      });
      rewinds.push(...entries);
      const newest = rewinds.at(-1);
      if (entries.length < pageSize) {
        const ranges = rangesOf(rewinds);
        return {
          hidden: (seq: Seq) => hiddenFrom(ranges, seq) !== undefined,
        };
      }
      after = newest?.seq;
    }
  });

type Hidden = Effect.Success<ReturnType<typeof hiddenIn>>["hidden"];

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
    return text.trim() === "" ? undefined : { seq: last.seq, text };
  });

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
          const reply = yield* lastText(session, input, previous, end.seq);
          if (reply !== undefined) return reply;
        }
        previous = end.seq;
      }
      const newest = entries.at(-1);
      if (entries.length < pageSize || newest === undefined) return undefined;
      page = newest.seq;
    }
  });

const modelOf = (session: SessionId) =>
  Effect.gen(function* () {
    const chosen = yield* Setting.get(titleModel);
    if (chosen !== null) return chosen;
    const own = yield* Actions.call(LoopApi.actions.model, { session });
    return "model" in own ? own.model : undefined;
  });

const exchangeOf = (session: SessionId) =>
  Effect.gen(function* () {
    const { hidden } = yield* hiddenIn(session);
    const first = yield* firstInput(session, hidden);
    if (first === undefined) return undefined;
    return { first, reply: yield* finalReply(session, first.seq, hidden) };
  });

const store = (session: SessionId, first: Seq, reply: Seq, title: string) =>
  Effect.gen(function* () {
    for (;;) {
      const { last } = yield* read({ session, order: "desc", limit: 1 });
      const now = yield* exchangeOf(session);
      if (now?.first.seq !== first || now.reply?.seq !== reply) return;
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

interface Request {
  readonly first: Seq;
  readonly reply: Seq | undefined;
  readonly fiber: Fiber.Fiber<unknown, unknown>;
}

const ask = (
  session: SessionId,
  input: typeof Input.Type,
  first: Seq,
  reply: { readonly seq: Seq; readonly text: string },
) =>
  Effect.gen(function* () {
    const model = yield* modelOf(session);
    if (model === undefined) return;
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
              text: requestText(
                { text: input.text, images: input.images?.length ?? 0 },
                reply.text,
              ),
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
    yield* store(session, first, reply.seq, title);
  });

// Decides under `deciding`, so it reads the transcript after every decision before it. The request
// itself runs outside the lock, and the fiber it holds never takes the lock again.
const attempt = (
  deciding: Semaphore.Semaphore,
  requests: Map<SessionId, Request>,
  session: SessionId,
) =>
  Effect.gen(function* () {
    const self = yield* Effect.fiber;
    const request = yield* deciding.withPermits(1)(
      Effect.gen(function* () {
        const exchange = yield* exchangeOf(session);
        const old = requests.get(session);
        if (
          old !== undefined &&
          old.first === exchange?.first.seq &&
          old.reply === exchange.reply?.seq
        )
          return undefined;
        if (old !== undefined) {
          yield* Fiber.interrupt(old.fiber);
          requests.delete(session);
        }
        const input = exchange?.first.input;
        if (exchange === undefined || input?.from !== ServerApi.name) return undefined;
        const { reply, first } = exchange;
        if (reply === undefined) return undefined;
        const {
          entries: [stored],
        } = yield* read({ session, where: kinds(titleKind), limit: 1 });
        if (stored !== undefined) return undefined;
        requests.set(session, { first: first.seq, reply: reply.seq, fiber: self });
        return { input, first: first.seq, reply };
      }),
    );
    if (request === undefined) return;
    yield* ask(session, request.input, request.first, request.reply).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (requests.get(session)?.fiber === self) requests.delete(session);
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

export const titling = (scope: Scope.Scope) => {
  const requests = new Map<SessionId, Request>();
  const deciding = Semaphore.makeUnsafe(1);
  const round = Effect.gen(function* () {
    const tail = yield* Actions.subscribe(TranscriptApi.actions.tail, {});
    yield* tail.pipe(
      Stream.filter(isDone),
      Stream.runForEach(({ session }) =>
        Effect.forkIn(attempt(deciding, requests, session), scope),
      ),
    );
  }).pipe(Effect.scoped);
  const asking = round.pipe(
    Effect.catchCauseIf(
      (cause) => !Cause.hasInterruptsOnly(cause),
      (cause) => Effect.logError(`pico/titles stopped following the transcript: ${message(cause)}`),
    ),
    Effect.andThen(Effect.sleep(everySecond)),
    Effect.forever,
  );
  const stop = (session: SessionId) =>
    Effect.suspend(() => {
      const request = requests.get(session);
      return request === undefined ? Effect.void : Fiber.interrupt(request.fiber);
    });
  return { asking, stop };
};
