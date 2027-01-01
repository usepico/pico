import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import { Actions, Hooks, type PluginName } from "@usepico/kernel-api";
import { type CallPart, ModelsApi, type Reply, type ToolCallId } from "@usepico/models/api";
import { type Seq, TranscriptApi } from "@usepico/transcript/api";
import { LoopApi } from "../api.ts";
import { type Answer, type LoopEntry, newEntry, type RunEnd } from "../entry.ts";
import { type Folded, hasWaitingInput, nothingFolded, type OpenRun } from "../request/fold.ts";
import { pluginsOn } from "../plugins-on.ts";
import { nextStep } from "./next-step.ts";
import { noResultText } from "../request/messages.ts";
import { keptContent } from "./reply-text.ts";
import { renderRequest } from "../request/render.ts";
import type { HeldReplies } from "./held-replies.ts";
import { endOpenRun, hasWaitingInputAfter } from "./run-marks.ts";
import type { Run } from "./run-fibers.ts";
import { catchUp } from "../request/session-reader.ts";

class RunClosed extends Data.TaggedError("RunClosed") {}

type Entries = (typeof TranscriptApi.actions.write.input.Type)["entries"];

const quietly = (cause: Cause.Cause<unknown>) =>
  Cause.hasInterruptsOnly(cause) ||
  cause.reasons.every((reason) => Cause.isFailReason(reason) && reason.error instanceof RunClosed);

export const driveRun = (run: Run, next: (run: Run) => Effect.Effect<void>, held: HeldReplies) => {
  const { session } = run;
  let folded: Folded = nothingFolded;
  const entries: Array<LoopEntry> = [];

  const openRun = Effect.suspend(() =>
    folded.run?.start === run.start ? Effect.succeed(folded.run) : Effect.fail(new RunClosed()),
  );

  const sync = Effect.andThen(
    Effect.suspend(() => catchUp(session, folded)),
    (caught) => {
      folded = caught.folded;
      for (const entry of caught.read) entries.push(entry);
      return openRun;
    },
  );

  const write = (entries: (open: OpenRun) => Entries) =>
    Effect.gen(function* () {
      while (true) {
        const open = yield* openRun;
        const answer = yield* Actions.call(TranscriptApi.actions.write, {
          session,
          entries: entries(open),
          expect: { last: folded.last },
        });
        if (answer._tag === "Written") return answer.seqs;
        if (answer._tag !== "Conflict") return yield* new RunClosed();
        yield* sync;
      }
    });

  const end = (runEnd: RunEnd) =>
    Effect.gen(function* () {
      const [, nextStart] = yield* write((open) => {
        const final =
          runEnd._tag === "Done" && open.waitsForUser
            ? ({ _tag: "WaitingForUser" } as const)
            : runEnd;
        return hasWaitingInput(folded, open)
          ? [newEntry.runEnd(final), newEntry.runStart]
          : [newEntry.runEnd(final)];
      });
      if (nextStart !== undefined) yield* next({ session, start: nextStart, resume: false });
    });

  const writeResult = (call: ToolCallId, answer: typeof Answer.Type, startedAt?: number) => {
    const { failed, text, action, output, images } = answer;
    return write(() => [
      newEntry.toolResult({
        call,
        failed,
        text,
        ...(startedAt === undefined ? {} : { startedAt }),
        ...(action === undefined ? {} : { action }),
        ...(output === undefined ? {} : { output }),
        ...(images === undefined ? {} : { images }),
      }),
    ]);
  };

  const answerCall = (cwd: string, { id, name, input }: CallPart, how: "run" | "resume") =>
    Effect.gen(function* () {
      const plugins = yield* pluginsOn(session);
      const startedAt = how === "run" ? yield* Clock.currentTimeMillis : undefined;
      const { result } = yield* Hooks.run(
        LoopApi.hooks[how === "run" ? "tool-call" : "resume-tool-call"],
        { session, cwd, plugins, call: { id, name, input }, result: null },
        { plugins },
      );
      yield* writeResult(
        id,
        result ??
          (how === "run"
            ? { failed: true, text: `no plugin ran the tool ${name}` }
            : { failed: true, text: noResultText }),
        startedAt,
      );
    });

  const keepReply = (
    cwd: string,
    reply: Reply,
    seen: Seq,
    startedAt: number,
    plugins: ReadonlyArray<PluginName>,
  ) =>
    held.during(
      { session, start: run.start, reply: { ...reply, seen, startedAt } },
      Effect.gen(function* () {
        const answered = yield* Hooks.run(
          LoopApi.hooks.reply,
          { session, cwd, content: structuredClone(reply.content), embeds: [] },
          { plugins },
        );
        const { embeds } = answered;
        const kept = keptContent(reply.content, answered.content);
        if (typeof kept === "string")
          yield* Effect.logWarning(
            `the reply hook changed more than the text of a text part, so the reply stays as the model wrote it: ${kept}`,
          );
        const content = typeof kept === "string" ? reply.content : kept;
        yield* write(() => [
          newEntry.modelResult({
            ...reply,
            content,
            seen,
            startedAt,
            ...(embeds.length === 0 ? {} : { embeds }),
          }),
        ]);
      }),
    );

  const steps = Effect.gen(function* () {
    const found = yield* Actions.call(TranscriptApi.actions.session, { session });
    if (found === null) return yield* new RunClosed();
    const { cwd } = found;
    if (run.resume) {
      yield* sync;
      yield* write(() => [newEntry.resume]);
    }
    while (true) {
      const open = yield* sync;
      const step = nextStep(open);
      if (step._tag === "End") return step.end;
      if (step._tag === "Answer") {
        yield* step.how === "lost"
          ? writeResult(step.call.id, { failed: true, text: noResultText })
          : answerCall(cwd, step.call, step.how);
        continue;
      }
      if (step.after !== undefined) {
        yield* Effect.sleep(step.after);
        yield* sync;
      }
      const { last: seen, model } = folded;
      if (seen === null) return yield* new RunClosed();
      if (model === undefined)
        return { _tag: "Failed", error: "session has no model" } satisfies RunEnd;
      const plugins = yield* pluginsOn(session);
      const request = yield* renderRequest(session, cwd, model, entries.slice(), seen, plugins);
      const startedAt = yield* Clock.currentTimeMillis;
      const answer = yield* Effect.result(Actions.call(ModelsApi.actions.reply, request));
      if (answer._tag === "Failure")
        return { _tag: "Failed", error: answer.failure.message } satisfies RunEnd;
      const result = answer.success;
      if (result._tag === "Reply") yield* keepReply(cwd, result, seen, startedAt, plugins);
      else yield* write(() => [newEntry.modelResult({ ...result, seen, startedAt })]);
    }
  });

  const waiting = (start: Seq) =>
    Effect.catch(hasWaitingInputAfter(session, start), (error) =>
      Effect.as(
        Effect.logError(
          "the loop could not tell whether an input waits; the run ends without starting the next",
          error,
        ),
        false,
      ),
    );

  const failed = (cause: Cause.Cause<unknown>) =>
    Effect.gen(function* () {
      yield* Effect.logError("the run stopped on an error; it ends Failed", cause);
      const error = Cause.prettyErrors(cause)
        .map(({ message }) => message)
        .join("; ");
      const ended = yield* endOpenRun(session, { _tag: "Failed", error }, held, {
        only: run.start,
        waiting,
      });
      if (ended._tag === "Ended" && ended.next !== undefined)
        yield* next({ session, start: ended.next, resume: false });
    });

  return Effect.flatMap(steps, end).pipe(
    Effect.catchCause((cause) => (quietly(cause) ? Effect.void : failed(cause))),
    Effect.catchCause((cause) =>
      quietly(cause)
        ? Effect.void
        : Effect.logError(
            "the run could not end; it stays open until an interrupt closes it or a restart resumes it",
            cause,
          ),
    ),
    Effect.annotateLogs({ session, run: run.start }),
  );
};
