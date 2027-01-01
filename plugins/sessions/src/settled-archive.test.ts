import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type { Script } from "@usepico/kernel/testing";
import { ActionFailed, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { newUlid } from "@usepico/ulid";
import {
  answer,
  archive,
  I2,
  inputsFrom,
  type Options,
  R1,
  R2,
  type ScriptedModels,
  runEnds,
  scriptedModels,
  started,
  tempDir,
  text,
  until,
} from "../test/sessions.ts";
import { asUi, begin, end, seqOf, settled, spawnedBy, settledInASecond } from "../test/settled.ts";

const run = <A>(
  script: (models: ScriptedModels, dir: string) => Script<A>,
  more: Options["more"] = [],
) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const models = yield* scriptedModels;
    return yield* asUi(dir, models, script(models, dir), { more });
  });

const replied = (models: ScriptedModels, dir: string, reply: string) =>
  Effect.gen(function* () {
    const after = yield* seqOf(started(R1, dir));
    yield* answer(models, R1, text(reply));
    yield* until(R1, runEnds(1));
    return after;
  });

const hasReport = (session: SessionId, count: number) =>
  until(session, (entries) => inputsFrom(entries, "pico/jobs").length === count);

const diskNotice = Effect.flatMap(newUlid, (id) =>
  Actions.call(LoopApi.actions.notify, {
    session: R1,
    id: InputId.make(id),
    text: "The disk is almost full.",
    start: Seq.make(0),
  }),
);

const refusesDeletes = Plugin.define(Plugin.api("acme/keeper", {}), {
  setup: () =>
    Hooks.on(LoopApi.hooks.deleted, () => ActionFailed.failed("the disk is full"), {
      stage: "extend",
    }),
});

const archived = { _tag: "Archived" };
const noSession = { _tag: "NoSession" };
const done = (reply: string) => ({ _tag: "Settled", end: { _tag: "Done" }, reply });

describe("settled of a session that is archived or deleted", () => {
  it.effect(
    "answers NoSession at once for a session that does not exist, one deleted while it waits, and one whose delete started and failed",
    () =>
      Effect.gen(function* () {
        const gone = yield* run((models, dir) =>
          Effect.gen(function* () {
            const missing = yield* settled(Seq.make(1), 60, R2);
            const after = yield* seqOf(started(R1, dir));
            yield* models.next(R1);
            const waiting = yield* Effect.forkChild(settled(after));
            const early = yield* settledInASecond(after);
            yield* Actions.call(TranscriptApi.actions.delete, { session: R1 });
            return { missing, early, deleted: yield* Fiber.join(waiting) };
          }),
        );
        const kept = yield* run(
          (models, dir) =>
            Effect.gen(function* () {
              const after = yield* replied(models, dir, "ok");
              yield* archive(R1);
              const before = yield* settled(after);
              yield* Effect.exit(Actions.call(LoopApi.actions.delete, { session: R1 }));
              return { before, after: yield* settled(after) };
            }),
          [refusesDeletes],
        );
        expect(gone).toStrictEqual({
          missing: noSession,
          early: { _tag: "TimedOut" },
          deleted: noSession,
        });
        expect(kept).toStrictEqual({ before: done("ok"), after: noSession });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Archived at once when it is archived while its job runs, again once the job's report is held behind 200 other notices, and again once it is unarchived, until a new message's run ends",
    () =>
      Effect.gen(function* () {
        const seen = yield* run((models, dir) =>
          Effect.gen(function* () {
            const after = yield* seqOf(started(R1, dir));
            yield* begin(R1);
            yield* answer(models, R1, text("tests are running"));
            yield* until(R1, runEnds(1));
            const waiting = yield* Effect.forkChild(settled(after));
            const early = yield* settledInASecond(after);
            yield* archive(R1);
            const waited = yield* Fiber.join(waiting);
            const jobRuns = yield* settled(after);
            yield* Effect.repeat(diskNotice, { times: 199 });
            yield* end("cancelled");
            yield* hasReport(R1, 1);
            const reportHeld = yield* settled(after);
            yield* archive(R1, false);
            const unarchived = yield* settled(after);
            const next = yield* seqOf(
              Actions.call(LoopApi.actions.send, { session: R1, id: I2, text: "继续" }),
            );
            yield* answer(models, R1, text("好了"));
            return {
              early,
              waited,
              jobRuns,
              reportHeld,
              unarchived,
              next: yield* settled(next),
            };
          }),
        );
        expect(seen).toStrictEqual({
          early: { _tag: "TimedOut" },
          waited: archived,
          jobRuns: archived,
          reportHeld: archived,
          unarchived: archived,
          next: done("好了"),
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Archived, first and later, when it is archived while only its child's job runs, also once the child alone is unarchived, until a new message's run ends",
    () =>
      Effect.gen(function* () {
        const seen = yield* run((models, dir) =>
          Effect.gen(function* () {
            const after = yield* seqOf(started(R1, dir));
            const child = yield* spawnedBy(R1, dir);
            yield* begin(child);
            yield* answer(models, R1, text("等着"));
            yield* until(R1, runEnds(1));
            yield* answer(models, child, text("tests are running"));
            yield* answer(models, R1, text("好"));
            yield* until(R1, runEnds(2));
            const waiting = yield* Effect.forkChild(settled(after));
            const early = yield* settledInASecond(after);
            yield* archive(R1);
            const waited = yield* Fiber.join(waiting);
            const jobRuns = yield* settled(after);
            yield* end("cancelled");
            yield* hasReport(child, 1);
            const reportHeld = yield* settled(after);
            yield* archive(child, false);
            const childUnarchived = yield* settled(after);
            const next = yield* seqOf(
              Actions.call(LoopApi.actions.send, { session: R1, id: I2, text: "继续" }),
            );
            yield* answer(models, R1, text("好了"));
            return {
              early,
              waited,
              jobRuns,
              reportHeld,
              childUnarchived,
              next: yield* settled(next),
            };
          }),
        );
        expect(seen).toStrictEqual({
          early: { _tag: "TimedOut" },
          waited: archived,
          jobRuns: archived,
          reportHeld: archived,
          childUnarchived: archived,
          next: done("好了"),
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Interrupted when archiving ended its open run, and its Done when it was archived after it settled, also when another plugin's notice came in since",
    () =>
      Effect.gen(function* () {
        const cut = yield* run((models, dir) =>
          Effect.gen(function* () {
            const after = yield* seqOf(started(R1, dir));
            yield* models.next(R1);
            const waiting = yield* Effect.forkChild(settled(after));
            const early = yield* settledInASecond(after);
            yield* archive(R1);
            return {
              early,
              waited: yield* Fiber.join(waiting),
              later: yield* settled(after),
            };
          }),
        );
        const settledBefore = yield* run((models, dir) =>
          Effect.gen(function* () {
            const after = yield* replied(models, dir, "ok");
            yield* archive(R1);
            const first = yield* settled(after);
            const held = yield* diskNotice;
            return { first, held: held._tag, later: yield* settled(after) };
          }),
        );
        const interrupted = { _tag: "Settled", end: { _tag: "Interrupted" }, reply: null };
        expect(cut).toStrictEqual({
          early: { _tag: "TimedOut" },
          waited: interrupted,
          later: interrupted,
        });
        expect(settledBefore).toStrictEqual({
          first: done("ok"),
          held: "Held",
          later: done("ok"),
        });
      }).pipe(Effect.scoped),
  );
});
