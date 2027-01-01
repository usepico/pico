// Runs pico/rewind-ui on a real kernel with the real pico/transcript, pico/loop, pico/tools and pico/rewind,
// beside a pico/models double whose requests wait until the test answers them.
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { composerUi } from "@usepico/composer-ui";
import { conversationUi } from "@usepico/conversation-ui";
import { type Script, withKernel } from "@usepico/kernel/testing";
import { Actions, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import {
  type HeldRequest,
  nextRequest,
  reply,
  scriptedModels,
  text,
} from "@usepico/models/testing";
import { fable } from "@usepico/models/testing";
import { rewind } from "@usepico/rewind";
import { rewindUi } from "@usepico/rewind-ui";
import { RewindUiApi } from "@usepico/rewind-ui/api";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";
import { ui } from "@usepico/ui";

export { readAll } from "@usepico/loop/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");

export interface Interrupts {
  // How many pico/loop/interrupt calls began.
  began: number;
  hold: boolean;
  // Set to make the first interrupt wait here, before it runs, until the deferred is done.
  readonly release: Deferred.Deferred<void>;
}

const watching = (interrupts: Interrupts) =>
  Plugin.define(Plugin.api("acme/interrupts", {}), {
    setup: () =>
      Hooks.on(
        KernelApi.hooks["action-call"],
        (value) =>
          Effect.suspend(() => {
            if (value.call.action !== LoopApi.actions.interrupt.name) return Effect.succeed(value);
            interrupts.began += 1;
            return interrupts.hold && interrupts.began === 1
              ? Effect.as(Deferred.await(interrupts.release), value)
              : Effect.succeed(value);
          }),
        { stage: "extend" },
      ),
  });

export interface Session {
  readonly interrupts: Interrupts;
  readonly next: Effect.Effect<HeldRequest>;
  // Sends S1's nth input, from 1, and answers its seq.
  readonly send: (nth: number, words: string) => Script<Seq>;
  // Sends S1's nth input, answers its request with words in lower case and waits until its run ends.
  readonly turn: (nth: number, words: string) => Script<Seq>;
}

export const withSession = <A>(script: (session: Session) => Script<A>) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    const interrupts: Interrupts = { began: 0, hold: false, release: yield* Deferred.make<void>() };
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
      interrupts,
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
        ["transcript", transcript],
        ["models", models.definition],
        ["loop", loop],
        ["tools", tools],
        ["rewind", rewind],
        ["ui", ui],
        ["composer-ui", composerUi],
        ["conversation-ui", conversationUi],
        ["rewind-ui", rewindUi],
        ["interrupts", watching(interrupts)],
      ],
      script(session),
    );
    return { value, seen: models.seen };
  });

export const create = Actions.call(LoopApi.actions.create, {
  id: S1,
  cwd: "/tmp/w",
  model: fable,
});

export const rewindId = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXR1");

export const takeBackAfter = (after: Seq, id = rewindId, session = S1) =>
  Actions.call(RewindUiApi.actions["take-back"], { session, id, after });

// Edits the input at seq: the conversation goes on after the entry before it.
export const takeBack = (input: Seq, session = S1, id = rewindId) =>
  Effect.gen(function* () {
    const {
      entries: [before],
    } = yield* Actions.call(TranscriptApi.actions.read, {
      session,
      before: input,
      order: "desc",
      limit: 1,
    });
    return yield* takeBackAfter(before?.seq ?? Seq.make(0), id, session);
  });
