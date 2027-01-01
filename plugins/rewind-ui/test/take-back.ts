// Runs pico/rewind-ui on a real kernel with the real pico/transcript, pico/loop, pico/tools and pico/rewind,
// beside a pico/models double whose requests wait until the test answers them.
import * as Effect from "effect/Effect";
import { composerUi } from "@usepico/composer-ui";
import { conversationUi } from "@usepico/conversation-ui";
import { type Script, withKernel } from "@usepico/kernel/testing";
import { Actions } from "@usepico/kernel-api";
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
import { type Seq, SessionId } from "@usepico/transcript/api";
import { ui } from "@usepico/ui";

export { readAll } from "@usepico/loop/testing";
export { user } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");

export const said = (words: string) => ({
  role: "assistant",
  model: fable,
  parts: [{ type: "text", text: words }],
});

export interface Session {
  readonly next: Effect.Effect<HeldRequest>;
  // Sends S1's nth input, from 1, and answers its seq.
  readonly send: (nth: number, words: string) => Script<Seq>;
  // Sends S1's nth input, answers its request with words in lower case and waits until its run ends.
  readonly turn: (nth: number, words: string) => Script<Seq>;
}

export const withSession = <A>(script: (session: Session) => Script<A>) =>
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
        ["transcript", transcript],
        ["models", models.definition],
        ["loop", loop],
        ["tools", tools],
        ["rewind", rewind],
        ["ui", ui],
        ["composer-ui", composerUi],
        ["conversation-ui", conversationUi],
        ["rewind-ui", rewindUi],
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

export const takeBack = (input: Seq, session = S1) =>
  Actions.call(RewindUiApi.actions["take-back"], { session, input });
