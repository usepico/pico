import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { RewindApi } from "@usepico/rewind/api";
import { rewindBefore } from "@usepico/rewind/testing";
import { Seq } from "@usepico/transcript/api";
import { AskApi } from "@usepico/ask/api";
import {
  answer,
  asUi,
  calls,
  I3,
  openAsk,
  questions,
  readAll,
  runEnds,
  S1,
  scriptedModels,
  started,
  tempDir,
  text,
  until,
  userTexts,
} from "../test/ask.ts";

const askCall = () => calls("ask", { questions } as never, "call_1");

describe("the answer across versions of a conversation", () => {
  const back = (after: Seq, nth: number) =>
    Actions.call(RewindApi.actions.to, {
      session: S1,
      id: InputId.make(`01KDVDNAZ9GMVY4WD7SY5WWXR${nth}`),
      after,
    });

  it.effect(
    "takes the answer to an ask left open in version 1 after an edit and a return to version 1, and the model reads it once",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started(S1, dir);
            yield* answer(models, askCall());
            const ask = openAsk(yield* until(S1, runEnds(1)));
            const endOne = (yield* readAll(S1)).at(-1)?.seq ?? Seq.make(0);
            const first = (yield* readAll(S1)).find(({ kind }) => kind === "input");
            yield* rewindBefore(S1, first?.seq ?? Seq.make(0));
            yield* Actions.call(LoopApi.actions.send, { session: S1, id: I3, text: "other" });
            yield* answer(models, text("fine"));
            yield* until(S1, runEnds(2));
            const hiddenNow = openAsk(yield* readAll(S1));
            yield* back(endOne, 1);
            const reopened = openAsk(yield* readAll(S1))?.seq === ask?.seq;
            const to = Actions.call(AskApi.actions.answer, {
              session: S1,
              ask: ask?.seq ?? (0 as never),
              answers: [{ pick: "The cheap one" }, null, null],
            });
            const sent = yield* to;
            const request = yield* answer(models, text("ok"));
            yield* until(S1, runEnds(3));
            const again = yield* to;
            const entries = yield* readAll(S1);
            return { hiddenNow, reopened, sent, again, request, entries };
          }),
        );
        expect(seen.hiddenNow).toBeNull();
        expect(seen.reopened).toBe(true);
        expect(seen.sent._tag).toBe("Sent");
        expect(seen.again).toStrictEqual(seen.sent);
        expect(
          userTexts(seen.request.input).filter((each) => each.includes("→ The cheap one")),
        ).toHaveLength(1);
        expect(
          seen.entries.filter(
            ({ kind, data }) => kind === "input" && JSON.stringify(data).includes("cheap one"),
          ),
        ).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "still calls an ask answered in version 1 answered after the conversation went to another version and back",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started(S1, dir);
            yield* answer(models, askCall());
            const ask = openAsk(yield* until(S1, runEnds(1)));
            const to = Actions.call(AskApi.actions.answer, {
              session: S1,
              ask: ask?.seq ?? (0 as never),
              answers: [{ pick: "The cheap one" }, null, null],
            });
            const sent = yield* to;
            yield* answer(models, text("ok"));
            const endOne = (yield* until(S1, runEnds(2))).at(-1)?.seq ?? Seq.make(0);
            const first = (yield* readAll(S1)).find(({ kind }) => kind === "input");
            yield* rewindBefore(S1, first?.seq ?? Seq.make(0));
            yield* Actions.call(LoopApi.actions.send, { session: S1, id: I3, text: "other" });
            yield* answer(models, text("fine"));
            yield* until(S1, runEnds(3));
            yield* back(endOne, 1);
            const after = yield* to;
            return {
              sent,
              after,
              inputs: (yield* readAll(S1)).filter(({ kind }) => kind === "input").length,
            };
          }),
        );
        expect(seen.sent._tag).toBe("Sent");
        expect(seen.after).toStrictEqual(seen.sent);
        expect(seen.inputs).toBe(3);
      }).pipe(Effect.scoped),
  );
});
