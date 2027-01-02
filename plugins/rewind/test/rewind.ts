// Runs pico/rewind on a real kernel with the real pico/transcript, pico/loop and pico/tools, beside a
// pico/models double whose requests wait until the test answers them.
import * as Effect from "effect/Effect";
import { type Mounted, type Script, withKernel } from "@usepico/kernel/testing";
import { Actions } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import {
  fable,
  type HeldRequest,
  nextRequest,
  type ReplyInput,
  reply,
  scriptedModels,
  text,
} from "@usepico/models/testing";
import { rewind } from "@usepico/rewind";
import { RewindApi } from "@usepico/rewind/api";
import { rewindBefore } from "@usepico/rewind/testing";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { Seq, SessionId } from "@usepico/transcript/api";

import { readAll } from "@usepico/loop/testing";

export { readAll };
export { user } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S8 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T8");
export const S9 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");

export const said = (words: string) => ({
  role: "assistant",
  model: fable,
  parts: [{ type: "text", text: words }],
});

export interface Session {
  // The next model request, left unanswered.
  readonly next: Effect.Effect<HeldRequest>;
  // Sends S1's nth input, from 1, with words, and answers its seq.
  readonly send: (nth: number, words: string) => Script<Seq>;
  // Sends S1's nth input with words, answers its request with words in lower case, and waits until
  // its run ends; answers the input's seq.
  readonly turn: (nth: number, words: string) => Script<Seq>;
}

export interface Options {
  // The pico/transcript in the kernel in place of the real one.
  readonly transcript?: typeof transcript;
  // More plugins in the kernel, each under its own data directory name.
  readonly plugins?: ReadonlyArray<Mounted>;
  // The data directory of the kernel, which a second run over the same one starts again from.
  readonly dir?: string;
}

// Runs script on a kernel in a temp directory once every plugin is up, and answers the script's
// value and each model request's input.
export const withSession = <A>(script: (session: Session) => Script<A>, options: Options = {}) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    const send = (nth: number, words: string) =>
      Effect.flatMap(
        Actions.call(LoopApi.actions.send, {
          session: S1,
          id: InputId.make(`01KDVDNAZ9GMVY4WD7SY5WWXH${nth}`),
          text: words,
        }),
        (sent) =>
          sent._tag === "NoSession" ? Effect.die("no session S1") : Effect.succeed(sent.seq),
      );
    const session: Session = {
      next: nextRequest(models),
      send,
      turn: (nth, words) =>
        Effect.gen(function* () {
          const seq = yield* send(nth, words);
          yield* reply(yield* nextRequest(models), text(words.toLowerCase()));
          yield* until(S1, runEnds(nth));
          return seq;
        }),
    };
    const value = yield* withKernel(
      [
        ["transcript", options.transcript ?? transcript],
        ["models", models.definition],
        ["loop", loop],
        ["tools", tools],
        ["rewind", rewind],
        ...(options.plugins ?? []),
      ],
      script(session),
      options.dir === undefined ? {} : { dir: options.dir },
    );
    const seen: ReadonlyArray<ReplyInput> = models.seen;
    return { value, seen };
  });

export const create = Actions.call(LoopApi.actions.create, {
  id: S1,
  cwd: "/tmp/w",
  model: fable,
});

// Edits the input at seq: the conversation goes on after the entry before it.
export const rewindTo = (input: Seq, session = S1) => rewindBefore(session, input);

// The conversation goes on after the entry at seq, under an id of the test's choosing.
export const rewindAfter = (after: Seq, id: InputId, session = S1) =>
  Actions.call(RewindApi.actions.to, { session, id, after });

// The seq of the newest entry of the session, 0 for none.
export const newest = (session = S1) =>
  Effect.map(readAll(session), (entries) => entries.at(-1)?.seq ?? Seq.make(0));

export const messages = (seen: ReadonlyArray<ReplyInput>) => seen.map(({ messages }) => messages);
