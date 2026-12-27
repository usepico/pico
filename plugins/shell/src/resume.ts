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

export const resumed = (commands: Store, { command, session, call }: Call) =>
  Effect.gen(function* () {
    const found = yield* commands.newest(
      session,
      (meta) => meta.call === call && meta.command === command,
    );
    if (found === undefined) {
      const maybe = yield* commands.newest(session, (meta) =>
        meta.call === undefined ? meta.command === command : meta.call === call,
      );
      return yield* ActionFailed.failed(
        maybe === undefined ? resumeText.unstarted : resumeText.unrecorded,
      );
    }
    const { id, dir } = found;
    const settled = Effect.gen(function* () {
      for (;;) {
        // Recovery writes the job file before it removes the live entry, so read them in this order.
        const live = yield* commands.isLive(id);
        if (yield* commands.isJob(dir)) {
          return {
            _tag: "Running",
            job: id,
            output: "",
            log: outPath(dir),
            text: resumeText.running(id, outPath(dir)),
          } as const;
        }
        if (!live) {
          const began = (yield* commands.pid(dir)) !== undefined || (yield* commands.hasOut(dir));
          const exit = (yield* commands.endedAs(dir)) ?? (began ? lost : undefined);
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
