import * as Effect from "effect/Effect";
import { type Script, tempDir, withKernel } from "@usepico/kernel/testing";
import { Actions } from "@usepico/kernel-api";
import { transcript } from "@usepico/transcript";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const S9 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");

// pico/transcript's data dir, which is not named transcript.
export const dataDir = Effect.map(tempDir, (root) => `${root}/plugin-transcript`);

export const asChat = <A>(dir: string, script: Script<A>) => {
  const slash = dir.lastIndexOf("/");
  return withKernel([[dir.slice(slash + 1), transcript]], script, {
    dir: dir.slice(0, slash),
    user: `${dir}-user`,
    homedir: `${dir}-home`,
  });
};

type Write = typeof TranscriptApi.actions.write.input.Type;

export const written = (session: SessionId, entries: Write["entries"]) =>
  Effect.flatMap(Actions.call(TranscriptApi.actions.write, { session, entries }), (answer) =>
    answer._tag === "Written" ? Effect.succeed(answer.seqs) : Effect.die(answer),
  );
