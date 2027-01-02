import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ToolCallId, ToolName } from "@usepico/models/api";
import { Seq } from "@usepico/transcript/api";
import {
  acmeNotifier,
  answer,
  asUi,
  fable,
  I2,
  replyWith,
  runEnds,
  S1,
  S2,
  scriptedModels,
  started,
  tempDir,
  text,
  until,
  watching,
} from "../../test/loop.ts";
import { answeringLater, idleSession, openRun, pausing } from "../../test/resume-runs.ts";

const { create, interrupt, notify, send } = LoopApi.actions;

const notice = (id: typeof I2, said: string) => ({
  session: S1,
  id,
  text: said,
  start: Seq.make(0),
});

const asks = replyWith([
  { type: "call", id: ToolCallId.make("c1"), name: ToolName.make("asker"), input: {} },
]);

const asker = Hooks.on(
  LoopApi.hooks["tool-call"],
  (value) =>
    Effect.gen(function* () {
      yield* Actions.call(LoopApi.actions["wait-for-user"], { session: value.session });
      return { ...value, result: { failed: false, text: "Asked." } };
    }),
  { stage: "extend" },
);

describe("pico/loop/states paused", () => {
  it.effect(
    "is true for a held open run that is also running, turns false when a message goes on with it, and running ends with the run",
    () =>
      Effect.gen(function* () {
        const dir = yield* openRun;
        const models = yield* scriptedModels;
        yield* asUi(
          models,
          Effect.gen(function* () {
            const { row } = yield* watching;
            const held = yield* row(S1, { paused: true });
            expect(held.running).toBe(true);
            yield* Actions.call(send, { session: S1, id: I2, text: "还是不行" });
            const going = yield* row(S1, { paused: false });
            expect(going.running).toBe(true);
            yield* answer(models, text("换根线"));
            const ended = yield* row(S1, { running: false });
            expect(ended.paused).toBe(false);
          }),
          { dir, more: () => pausing },
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is false until the resume-runs handlers have answered, and then follows the answer",
    () =>
      Effect.gen(function* () {
        const dir = yield* openRun;
        const holding = answeringLater();
        const models = yield* scriptedModels;
        yield* asUi(
          models,
          Effect.gen(function* () {
            const { row, current } = yield* watching;
            yield* row(S1, { running: true });
            expect(current(S1)?.paused).toBe(false);
            yield* holding.answer(false);
            yield* row(S1, { paused: true });
          }),
          { dir, more: () => holding.handler },
        );
        const resuming = answeringLater();
        const resumed = yield* scriptedModels;
        yield* asUi(
          resumed,
          Effect.gen(function* () {
            const lists: Array<boolean> = [];
            const { row } = yield* watching;
            yield* Actions.subscribe(LoopApi.actions.states, {}).pipe(
              Effect.flatMap((states) =>
                Stream.runForEach(states, (list) =>
                  Effect.sync(() => {
                    lists.push(list.some(({ paused }) => paused));
                  }),
                ).pipe(Effect.forkScoped),
              ),
            );
            yield* resuming.answer(true);
            yield* answer(resumed, text("好"));
            yield* row(S1, { running: false });
            expect(lists).not.toContain(true);
          }),
          { dir, more: () => resuming.handler },
        );
      }).pipe(Effect.scoped),
  );

  it.effect("is never true in a start that resumes runs", () =>
    Effect.gen(function* () {
      const dir = yield* openRun;
      const models = yield* scriptedModels;
      yield* asUi(
        models,
        Effect.gen(function* () {
          const seen: Array<boolean> = [];
          const states = yield* Actions.subscribe(LoopApi.actions.states, {});
          yield* Stream.runForEach(states, (list) =>
            Effect.sync(() => {
              seen.push(list.some(({ paused }) => paused));
            }),
          ).pipe(Effect.forkScoped);
          yield* answer(models, text("先看一下电源"));
          yield* until(S1, runEnds(1));
          expect(seen.length).toBeGreaterThan(0);
          expect(seen).not.toContain(true);
        }),
        { dir },
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "is true for an idle session whose notice opened a run that is held, false for one with no open run and for a new session",
    () =>
      Effect.gen(function* () {
        const dir = yield* idleSession;
        const acme = yield* acmeNotifier;
        const models = yield* scriptedModels;
        yield* asUi(
          models,
          Effect.gen(function* () {
            const { row } = yield* watching;
            const idle = yield* row(S1, { running: false });
            expect(idle.paused).toBe(false);
            yield* Actions.call(create, { id: S2, cwd: "/tmp/w", model: fable });
            expect((yield* row(S2, { running: false })).paused).toBe(false);
            yield* acme.as(Actions.call(notify, notice(I2, "job j1 done")));
            const noticed = yield* row(S1, { running: true });
            expect(noticed.paused).toBe(true);
            expect(models.seen).toStrictEqual([]);
          }),
          { dir, more: () => pausing, acme: acme.plugin },
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is false again once an interrupt ends the paused run, and the next start does not resume it",
    () =>
      Effect.gen(function* () {
        const dir = yield* openRun;
        const models = yield* scriptedModels;
        yield* asUi(
          models,
          Effect.gen(function* () {
            const { row } = yield* watching;
            yield* row(S1, { paused: true });
            yield* Actions.call(interrupt, { session: S1 });
            const stopped = yield* row(S1, { running: false });
            expect(stopped).toMatchObject({ paused: false, end: { tag: "Interrupted" } });
          }),
          { dir, more: () => pausing },
        );
        const later = yield* scriptedModels;
        yield* asUi(
          later,
          Effect.gen(function* () {
            const { row } = yield* watching;
            yield* row(S1, { running: false });
            expect(later.seen).toStrictEqual([]);
          }),
          { dir },
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps needsUser for a session that asked while a held notice's run is open, beside paused",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const acme = yield* acmeNotifier;
        const models = yield* scriptedModels;
        yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, asks);
            yield* until(S1, runEnds(1));
          }),
          { dir, more: () => asker },
        );
        const held = yield* scriptedModels;
        yield* asUi(
          held,
          Effect.gen(function* () {
            const { row } = yield* watching;
            yield* row(S1, { needsUser: true, running: false });
            yield* acme.as(Actions.call(notify, notice(I2, "job j1 done")));
            const noticed = yield* row(S1, { running: true });
            expect(noticed).toMatchObject({ needsUser: true, paused: true });
          }),
          { dir, more: () => Effect.andThen(asker, pausing), acme: acme.plugin },
        );
      }).pipe(Effect.scoped),
  );
});
