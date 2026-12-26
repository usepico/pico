import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ActionFailed } from "@usepico/kernel-api";
import type { SessionId } from "@usepico/transcript/api";
import { outPath, type Store } from "./commands.ts";
import { type Ending, lost } from "./ending.ts";
import { resumeWait, watchPoll } from "./limits.ts";
import { doneText, resumeText } from "./model-text.ts";

export const doneOf = (commands: Store, dir: string, exit: Ending) =>
  Effect.gen(function* () {
    const log = outPath(dir);
    const tail = yield* commands.tail(dir);
    return {
      _tag: "Done",
      exit,
      output: tail.text,
      cut: tail.cut,
      ...(tail.cut ? { log } : {}),
      text: doneText(tail, log, exit),
    } as const;
  });

interface Call {
  readonly command: string;
  readonly session: SessionId;
  readonly call: string;
}

// Only reads: the keeper's recovery alone turns a command into a job and finishes it. It writes a
// command's job file before it removes the command's live entry, and may do both between two reads,
// so the job file is read after the live entry.
export const resumed = (commands: Store, { command, session, call }: Call) =>
  Effect.gen(function* () {
    const found = yield* commands.newest(
      session,
      (meta) => meta.call === call && meta.command === command,
    );
    if (found === undefined) {
      const unrecorded = yield* commands.newest(
        session,
        (meta) => meta.call === undefined && meta.command === command,
      );
      return yield* ActionFailed.failed(
        unrecorded === undefined ? resumeText.unstarted : resumeText.unrecorded,
      );
    }
    const { id, dir } = found;
    const settled = Effect.gen(function* () {
      for (;;) {
        const live = yield* commands.isLive(id);
        if (yield* commands.isJob(dir)) {
          const tail = yield* commands.tail(dir);
          const log = outPath(dir);
          return {
            _tag: "Running",
            job: id,
            output: tail.text,
            log,
            text: resumeText.running(id, log),
          } as const;
        }
        if (!live) {
          const exit =
            (yield* commands.endedAs(dir)) ??
            ((yield* commands.pid(dir)) === undefined ? undefined : lost);
          if (exit === undefined) return yield* ActionFailed.failed(resumeText.unstarted);
          return yield* doneOf(commands, dir, exit);
        }
        yield* Effect.sleep(watchPoll);
      }
    });
    const answered = yield* Effect.timeoutOption(settled, resumeWait);
    return Option.isSome(answered)
      ? answered.value
      : yield* ActionFailed.failed(resumeText.unsettled);
  });
