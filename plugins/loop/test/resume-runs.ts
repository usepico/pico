import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Decision, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ToolCallId, ToolName } from "@usepico/models/api";
import { scriptedModels } from "@usepico/models/testing";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  nextRequest,
  onActionCall,
  replyWith,
  runEnds,
  S1,
  started,
  tempDir,
  text,
  until,
} from "./loop.ts";

export const resumeRuns = LoopApi.hooks["resume-runs"];

export const pausing = Hooks.on(resumeRuns, () => Effect.succeed({ resume: false }), {
  stage: "extend",
});

export const kinds = (entries: ReadonlyArray<{ readonly kind: string }>) =>
  entries.map(({ kind }) => kind);

export const openRun = Effect.gen(function* () {
  const dir = yield* tempDir;
  const models = yield* scriptedModels;
  yield* asUi(models, Effect.andThen(started, nextRequest(models)), { dir });
  return dir;
});

export const idleSession = Effect.gen(function* () {
  const dir = yield* tempDir;
  const models = yield* scriptedModels;
  yield* asUi(
    models,
    Effect.gen(function* () {
      yield* started;
      yield* answer(models, text("好的"));
      yield* until(S1, runEnds(1));
    }),
    { dir },
  );
  return dir;
});

export const callOf = (id: string, name: string) =>
  ({ type: "call", id: ToolCallId.make(id), name: ToolName.make(name), input: {} }) as const;

export const halfDoneCall = Effect.gen(function* () {
  const dir = yield* tempDir;
  const running = yield* Deferred.make<void>();
  const models = yield* scriptedModels;
  yield* asUi(
    models,
    Effect.gen(function* () {
      yield* started;
      yield* answer(models, replyWith([callOf("c1", "lpq")]));
      yield* Deferred.await(running);
    }),
    {
      dir,
      more: () =>
        Hooks.on(
          LoopApi.hooks["tool-call"],
          () => Effect.andThen(Deferred.succeed(running, undefined), Effect.never),
          { stage: "extend" },
        ),
    },
  );
  return dir;
});

export const recordingCalls = () => {
  const ran: Array<string> = [];
  const asked: Array<string> = [];
  const handlers = Effect.andThen(
    Hooks.on(
      LoopApi.hooks["tool-call"],
      (value) =>
        Effect.as(
          Effect.sync(() => ran.push(value.call.name)),
          value,
        ),
      { stage: "extend" },
    ),
    Hooks.on(
      LoopApi.hooks["resume-tool-call"],
      (value) =>
        Effect.succeed({
          ...(asked.push(value.call.name), value),
          result: { failed: false, text: "Checked." },
        }),
      { stage: "extend" },
    ),
  );
  return { ran, asked, handlers };
};

export const answeringLater = () => {
  const answered = Deferred.makeUnsafe<boolean>();
  return {
    answer: (resume: boolean) => Deferred.succeed(answered, resume),
    handler: Hooks.on(
      resumeRuns,
      () => Effect.map(Deferred.await(answered), (resume) => ({ resume })),
      { stage: "extend" },
    ),
  };
};

const readsState = Schema.is(
  Schema.Struct({
    session: Schema.String,
    order: Schema.Literal("desc"),
    limit: Schema.Literal(1),
  }),
);

export const failingStateReads = (session: SessionId, times: number, armed = false) => {
  let remaining = times;
  return {
    arm: Effect.sync(() => {
      armed = true;
    }),
    handler: onActionCall((value) => {
      const fails =
        armed &&
        remaining > 0 &&
        value.call.action === TranscriptApi.actions.read.name &&
        value.call.by === LoopApi.name &&
        value.decision._tag === "Continue" &&
        readsState(value.decision.input) &&
        value.decision.input.session === session;
      if (fails) remaining -= 1;
      return Effect.succeed(
        fails ? { call: value.call, decision: Decision.block("cannot read") } : value,
      );
    }),
  };
};
