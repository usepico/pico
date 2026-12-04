import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { Action, Delegate, type Entry, Plugin, Sessions, Transcript } from "@pico/plugin-api";
import { errors, s1 } from "../test/conversation.ts";
import { control } from "../test/control.ts";
import { input } from "../test/fixtures.ts";
import { leaver, noting } from "../test/delegated.ts";
import { echo } from "../test/plugins.ts";
import { probe } from "../test/probe.ts";
import { type Answer, script } from "../test/script.ts";
import {
  type Answer as Scripted,
  call,
  linesOf,
  models,
  reply,
  runEnds,
  scripted,
  text,
  transcriptOnce,
} from "../test/scripted.ts";
import { closingClock, shutdown } from "../test/shutdown.ts";

type Definition = NonNullable<Parameters<typeof probe>[0]["plugins"]>[number];

const Slow = Plugin.api("test/slow", {
  actions: {
    wait: Action.command({
      description: "Wait.",
      expose: "eager",
      output: Schema.Struct({}),
    }),
  },
});

const slow = (wait: Effect.Effect<void>) =>
  Plugin.define(Slow, {
    setup: () => Effect.succeed({ wait: { run: () => Effect.as(wait, {}) } }),
  });

const watched = Effect.gen(function* () {
  const started = yield* Deferred.make<void>();
  const stopped = yield* Deferred.make<void>();
  const wait = Deferred.succeed(started, undefined).pipe(
    Effect.andThen(Effect.never),
    Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
  );
  return { started, stopped, wait };
});

const nestedOnly = (entries: ReadonlyArray<Entry>) =>
  linesOf(entries).filter((line) => line.startsWith("nested"));

const plugins = (answers: ReadonlyArray<Scripted>, others: ReadonlyArray<Definition>) =>
  Effect.gen(function* () {
    const provider = yield* scripted();
    yield* provider.answer(...answers);
    return [provider.plugin, models(), ...others];
  });

const started = Effect.gen(function* () {
  yield* Sessions.create({ id: s1, cwd: "/work/S1" });
  yield* Sessions.send(s1, input("N1", "Print a test page."));
});

const waitStep = (seconds: number, limit: number) =>
  call("c1", "script_run", { steps: [{ action: "slow_wait", input: {}, seconds }], limit });

const cutOff: Answer = {
  outcome: {
    _tag: "Failure",
    code: "interrupted",
    message: "slow_wait ended with its parent call c1",
  },
  text: "interrupted: slow_wait ended with its parent call c1",
};

const held = (running: Deferred.Deferred<void>, release: Deferred.Deferred<void>) =>
  slow(Deferred.succeed(running, undefined).pipe(Effect.andThen(Deferred.await(release))));

describe("a delegated call's time", () => {
  it.effect("is its own timeout when that ends first, and it then writes a timeout row", () =>
    Effect.gen(function* () {
      const { started: running, wait } = yield* watched;
      const loaded = yield* plugins(
        [reply(waitStep(10, 60)), reply(text("Done."))],
        [slow(wait), script()],
      );
      const { early, lines } = yield* Effect.gen(function* () {
        yield* started;
        yield* Deferred.await(running);
        yield* TestClock.adjust("9999 millis");
        const early = nestedOnly(yield* Transcript.read(s1));
        yield* TestClock.adjust("1 milli");
        return { early, lines: linesOf(yield* transcriptOnce(s1, runEnds(1))) };
      }).pipe(Effect.provide(probe({ plugins: loaded })));
      const late = "timeout: slow_wait ran longer than 10s; it may or may not have taken effect";
      expect(early).toStrictEqual([]);
      expect(lines[3]).toBe(`nested c1/1 of c1 slow_wait {} => ${late}`);
      expect(lines[4]).toBe(
        `result c1 [{"outcome":{"_tag":"Failure","code":"timeout","message":"${late.slice(9)}"},"text":"${late}"}]`,
      );
      expect(lines.slice(5)).toStrictEqual(["Reply Done.", "run-end Done"]);
    }),
  );

  it.effect("under a parent declared with no time limit is bounded only by its own timeout", () =>
    Effect.gen(function* () {
      const running = yield* Deferred.make<void>();
      const Forward = Plugin.api("test/forward", {
        actions: {
          run: Action.command({
            description: "Call one action by name and hand back what the model would read.",
            expose: "eager",
            delegates: true,
            timeout: Duration.infinity,
            input: Schema.Struct({ action: Schema.String }),
            output: Schema.Struct({ text: Schema.String }),
          }),
        },
      });
      const forward = Plugin.define(Forward, {
        setup: () =>
          Effect.succeed({
            run: {
              run: ({ action }) =>
                Effect.map(Delegate.call(action, {}), ({ text: body }) => ({ text: body })),
            },
          }),
      });
      const Long = Plugin.api("test/long", {
        actions: {
          wait: Action.command({
            description: "Wait 20 minutes.",
            expose: "eager",
            timeout: Duration.minutes(30),
            output: Schema.Struct({}),
          }),
        },
      });
      const long = Plugin.define(Long, {
        setup: () =>
          Effect.succeed({
            wait: {
              run: () =>
                Deferred.succeed(running, undefined).pipe(
                  Effect.andThen(Effect.sleep(Duration.minutes(20))),
                  Effect.as({}),
                ),
            },
          }),
      });
      const loaded = yield* plugins(
        [reply(call("c1", "forward_run", { action: "long_wait" })), reply(text("Done."))],
        [forward, long],
      );
      const lines = yield* Effect.gen(function* () {
        yield* started;
        yield* Deferred.await(running);
        yield* TestClock.adjust("10 minutes");
        const atTen = linesOf(yield* Transcript.read(s1));
        yield* TestClock.adjust("10 minutes");
        return { atTen, done: linesOf(yield* transcriptOnce(s1, runEnds(1))) };
      }).pipe(Effect.provide(probe({ plugins: loaded })));
      const asked = ["input Print a test page.", "run-start", "Reply c1:forward_run"];
      expect(lines).toStrictEqual({
        atTen: asked,
        done: [
          ...asked,
          "nested c1/1 of c1 long_wait {} => {}",
          'result c1 {"text":"{}"}',
          "Reply Done.",
          "run-end Done",
        ],
      });
    }),
  );

  it.effect(
    "ends with its parent when the parent's timeout ends first, interrupting it and writing no row",
    () =>
      Effect.gen(function* () {
        const { started: running, stopped, wait } = yield* watched;
        const loaded = yield* plugins(
          [reply(waitStep(300, 60)), reply(text("Done."))],
          [slow(wait), script()],
        );
        const lines = yield* Effect.gen(function* () {
          yield* started;
          yield* Deferred.await(running);
          yield* TestClock.adjust("59999 millis");
          expect(linesOf(yield* Transcript.read(s1))).toHaveLength(3);
          yield* TestClock.adjust("1 milli");
          return linesOf(yield* transcriptOnce(s1, runEnds(1)));
        }).pipe(Effect.provide(probe({ plugins: loaded })));
        expect(lines.slice(2)).toStrictEqual([
          "Reply c1:script_run",
          "result c1 timeout: script_run ran longer than 1m; it may or may not have taken effect",
          "Reply Done.",
          "run-end Done",
        ]);
        expect(yield* Deferred.isDone(stopped)).toBe(true);
      }),
  );

  it.effect("ends when its parent returns, interrupted and without a row", () =>
    Effect.gen(function* () {
      const { started: running, stopped, wait } = yield* watched;
      const left = yield* Deferred.make<Answer>();
      const loaded = yield* plugins(
        [reply(call("c1", "leaver_run", { action: "slow_wait" })), reply(text("Done."))],
        [slow(wait), leaver(Deferred.await(running), Effect.void, left)],
      );
      const entries = yield* Effect.andThen(started, transcriptOnce(s1, runEnds(1))).pipe(
        Effect.provide(probe({ plugins: loaded })),
      );
      const ended = "slow_wait ended with its parent call c1";
      expect(yield* Deferred.await(left)).toStrictEqual({
        outcome: { _tag: "Failure", code: "interrupted", message: ended },
        text: `interrupted: ${ended}`,
      });
      expect(yield* Deferred.isDone(stopped)).toBe(true);
      expect(linesOf(entries).slice(2)).toStrictEqual([
        "Reply c1:leaver_run",
        "result c1 {}",
        "Reply Done.",
        "run-end Done",
      ]);
    }),
  );

  it.effect("ends when its parent's handler ends, before the parent's fiber exits", () =>
    Effect.gen(function* () {
      const running = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const left = yield* Deferred.make<Answer>();
      const releasedOnExit = Effect.andThen(
        Deferred.await(running),
        Effect.withFiber((fiber) =>
          Effect.sync(
            () => void fiber.addObserver(() => Deferred.doneUnsafe(release, Effect.void)),
          ),
        ),
      );
      const loaded = yield* plugins(
        [
          reply(call("c1", "leaver_run", { action: "slow_wait" })),
          Effect.as(Deferred.await(left), reply(text("Done."))),
        ],
        [held(running, release), leaver(releasedOnExit, Effect.void, left)],
      );
      const entries = yield* Effect.andThen(started, transcriptOnce(s1, runEnds(1))).pipe(
        Effect.provide(probe({ plugins: loaded })),
      );
      expect(yield* Deferred.await(left)).toStrictEqual(cutOff);
      expect(linesOf(entries).slice(2)).toStrictEqual([
        "Reply c1:leaver_run",
        "result c1 {}",
        "Reply Done.",
        "run-end Done",
      ]);
    }),
  );

  it.effect("made after its parent returned is interrupted without running or a row", () =>
    Effect.gen(function* () {
      const go = yield* Deferred.make<void>();
      const asked = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const left = yield* Deferred.make<Answer>();
      const loaded = yield* plugins(
        [
          reply(call("c1", "leaver_run", { action: "echo_echo" })),
          Deferred.succeed(asked, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.as(reply(text("Done."))),
          ),
        ],
        [echo, leaver(Effect.void, Deferred.await(go), left)],
      );
      const lines = yield* Effect.gen(function* () {
        yield* started;
        yield* Deferred.await(asked);
        yield* Deferred.succeed(go, undefined);
        yield* Deferred.await(left);
        yield* Deferred.succeed(release, undefined);
        return linesOf(yield* transcriptOnce(s1, runEnds(1)));
      }).pipe(Effect.provide(probe({ plugins: loaded })));
      expect((yield* Deferred.await(left)).text).toBe(
        "interrupted: echo_echo ended with its parent call c1",
      );
      expect(lines.slice(2)).toStrictEqual([
        "Reply c1:leaver_run",
        "result c1 {}",
        "Reply Done.",
        "run-end Done",
      ]);
    }),
  );

  it.effect.each(["timeout", "interrupt", "delete"] as const)(
    "in a fiber of its own ends at its parent's %s, before the parent cleans up, interrupted and without a row",
    (end) =>
      Effect.gen(function* () {
        const running = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const cleaning = yield* Deferred.make<void>();
        const cleaned = yield* Deferred.make<void>();
        const left = yield* Deferred.make<Answer>();
        const lingers = Deferred.await(running).pipe(
          Effect.andThen(Effect.never),
          Effect.onInterrupt(() =>
            Deferred.succeed(cleaning, undefined).pipe(Effect.andThen(Deferred.await(cleaned))),
          ),
        );
        const loaded = yield* plugins(
          [reply(call("c1", "leaver_run", { action: "slow_wait" })), reply(text("Done."))],
          [held(running, release), leaver(lingers, Effect.void, left)],
        );
        const lines = yield* Effect.gen(function* () {
          yield* started;
          yield* Deferred.await(running);
          const ending = yield* Effect.forkChild(
            end === "timeout"
              ? TestClock.adjust("1 minute")
              : end === "interrupt"
                ? Sessions.interrupt(s1)
                : Sessions.delete(s1),
          );
          yield* Deferred.await(cleaning);
          yield* Deferred.succeed(release, undefined);
          const answer = yield* Deferred.await(left);
          const during = linesOf(yield* Transcript.read(s1));
          yield* Deferred.succeed(cleaned, undefined);
          yield* Fiber.join(ending);
          const after = linesOf(
            end === "timeout" ? yield* transcriptOnce(s1, runEnds(1)) : yield* Transcript.read(s1),
          );
          return { answer, during, after };
        }).pipe(Effect.provide(probe({ plugins: loaded })));
        const asked = ["input Print a test page.", "run-start", "Reply c1:leaver_run"];
        const closed = [
          ...asked,
          "result c1 interrupted: the run ended before this call's result was written",
          "run-end Interrupted",
        ];
        const expected = {
          timeout: {
            during: asked,
            after: [
              ...asked,
              "result c1 timeout: leaver_run ran longer than 1m; it may or may not have taken effect",
              "Reply Done.",
              "run-end Done",
            ],
          },
          interrupt: { during: closed, after: closed },
          delete: { during: [], after: [] },
        };
        expect(lines).toStrictEqual({ answer: cutOff, ...expected[end] });
      }),
  );

  it.effect(
    "in a fiber of its own runs on through its parent's cleanup when the parent's handler interrupts itself, and writes its row",
    () =>
      Effect.gen(function* () {
        const running = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const left = yield* Deferred.make<Answer>();
        const quits = Deferred.await(running).pipe(
          Effect.andThen(Effect.interrupt),
          Effect.onInterrupt(() =>
            Deferred.succeed(release, undefined).pipe(Effect.andThen(Deferred.await(left))),
          ),
        );
        const loaded = yield* plugins(
          [reply(call("c1", "leaver_run", { action: "slow_wait" })), reply(text("Done."))],
          [held(running, release), leaver(quits, Effect.void, left)],
        );
        const lines = yield* Effect.andThen(started, transcriptOnce(s1, runEnds(1))).pipe(
          Effect.provide(probe({ plugins: loaded })),
        );
        expect(yield* Deferred.await(left)).toStrictEqual({
          outcome: { _tag: "Success", output: {} },
          text: "{}",
        });
        expect(linesOf(lines).slice(2)).toStrictEqual([
          "Reply c1:leaver_run",
          "nested c1/1 of c1 slow_wait {} => {}",
          "result c1 interrupted: leaver_run was interrupted",
          "Reply Done.",
          "run-end Done",
        ]);
      }),
  );
});

describe("a delegated call whose run closes", () => {
  it.effect.each(["interrupt", "delete"] as const)(
    "on %s is stopped without a row, and the close does not wait on it",
    (close) =>
      errors((logs) =>
        Effect.gen(function* () {
          const { started: running, stopped, wait } = yield* watched;
          const loaded = yield* plugins(
            [reply(waitStep(300, 600)), reply(text("Done."))],
            [slow(wait), script()],
          );
          const after = yield* Effect.gen(function* () {
            yield* started;
            yield* Deferred.await(running);
            yield* close === "interrupt" ? Sessions.interrupt(s1) : Sessions.delete(s1);
            return yield* Transcript.read(s1);
          }).pipe(Effect.provide(probe({ plugins: loaded })));
          expect(yield* Deferred.isDone(stopped)).toBe(true);
          expect(linesOf(after)).toStrictEqual(
            close === "interrupt"
              ? [
                  "input Print a test page.",
                  "run-start",
                  "Reply c1:script_run",
                  "result c1 interrupted: the run ended before this call's result was written",
                  "run-end Interrupted",
                ]
              : [],
          );
          expect(logs).toStrictEqual([]);
        }),
      ),
  );

  it.effect.each(["interrupt", "delete"] as const)(
    "on %s writes no row when the call returns after the close",
    (close) =>
      errors((logs) =>
        Effect.gen(function* () {
          const running = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          const returned = Deferred.succeed(running, undefined).pipe(
            Effect.andThen(Effect.uninterruptible(Deferred.await(release))),
          );
          const loaded = yield* plugins(
            [reply(waitStep(300, 600)), reply(text("Hello."))],
            [slow(returned), script()],
          );
          const lines = yield* Effect.gen(function* () {
            yield* started;
            yield* Deferred.await(running);
            const closing = yield* Effect.forkChild(
              close === "interrupt" ? Sessions.interrupt(s1) : Sessions.delete(s1),
            );
            yield* transcriptOnce(s1, (entries) =>
              close === "interrupt" ? entries.at(-1)?.kind === "run-end" : entries.length === 0,
            );
            if (close === "delete") yield* Sessions.create({ id: s1, cwd: "/work/S1" });
            yield* Deferred.succeed(release, undefined);
            yield* Fiber.join(closing);
            return linesOf(yield* Transcript.read(s1));
          }).pipe(Effect.provide(probe({ plugins: loaded })));
          expect(lines.filter((line) => line.startsWith("nested"))).toStrictEqual([]);
          expect(lines.at(-1)).toBe(close === "interrupt" ? "run-end Interrupted" : undefined);
          expect(logs).toStrictEqual([]);
        }),
      ),
  );

  it.effect(
    "from inside its own call still hands back its outcome, writes no row, and later calls do not run",
    () =>
      Effect.gen(function* () {
        const heard = yield* Ref.make<ReadonlyArray<Answer>>([]);
        const loaded = yield* plugins(
          [
            reply(
              call("c1", "script_run", {
                steps: [
                  { action: "control_interrupt", input: { session: s1 } },
                  { action: "echo_echo", input: { text: "Hi" } },
                ],
              }),
            ),
          ],
          [control(() => Effect.void), echo, script((answers) => Ref.set(heard, answers))],
        );
        const entries = yield* Effect.andThen(
          started,
          transcriptOnce(s1, (entries) => entries.at(-1)?.kind === "run-end"),
        ).pipe(Effect.provide(probe({ plugins: loaded })));
        expect(linesOf(entries)).toStrictEqual([
          "input Print a test page.",
          "run-start",
          "Reply c1:script_run",
          "result c1 interrupted: the run ended before this call's result was written",
          "run-end Interrupted",
        ]);
        expect(yield* Ref.get(heard)).toStrictEqual([
          { outcome: { _tag: "Success", output: {} }, text: "{}" },
          {
            outcome: {
              _tag: "Failure",
              code: "interrupted",
              message: "the run ended before echo_echo could run",
            },
            text: "interrupted: the run ended before echo_echo could run",
          },
        ]);
      }),
  );
});

describe("closing the core layer during a delegated call", () => {
  const answers = [reply(waitStep(300, 600)), reply(text("Printed."))];

  it.effect("writes nothing for a call still running", () =>
    Effect.gen(function* () {
      const stopped = yield* Deferred.make<void>();
      const wait = (close: Effect.Effect<void>) =>
        Effect.andThen(close, Effect.never).pipe(
          Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
        );
      expect(
        yield* shutdown({ answers, plugins: (close) => [slow(wait(close)), script()] }),
      ).toStrictEqual(["input Print a test page.", "run-start", "Reply c1:script_run"]);
      expect(yield* Deferred.isDone(stopped)).toBe(true);
    }),
  );

  it.effect("still writes the row of a call that returned, and nothing after it", () =>
    Effect.gen(function* () {
      let returned = false;
      expect(
        yield* shutdown({
          answers,
          plugins: () => [slow(Effect.sync(() => void (returned = true))), script()],
          clock: closingClock(() => {
            const tripped = returned;
            returned = false;
            return tripped;
          }),
        }),
      ).toStrictEqual([
        "input Print a test page.",
        "run-start",
        "Reply c1:script_run",
        "nested c1/1 of c1 slow_wait {} => {}",
      ]);
    }),
  );

  it.effect(
    "still writes the row of a call whose output encoding opens an interruptible region as the close begins",
    () =>
      Effect.gen(function* () {
        const step = { action: "notes_print", input: {} };
        expect(
          yield* shutdown({
            answers: [reply(call("c1", "script_run", { steps: [step] })), reply(text("Done."))],
            plugins: (close) => [
              noting(
                Effect.interruptible(
                  Effect.andThen(close, Effect.repeat(Effect.yieldNow, { times: 100 })),
                ),
              ),
              script(),
            ],
          }),
        ).toStrictEqual([
          "input Print a test page.",
          "run-start",
          "Reply c1:script_run",
          'nested c1/1 of c1 notes_print {} => {"note":"printed"}',
        ]);
      }),
  );

  it.effect(
    "ends a call in a fiber of its own before its parent cleans up, interrupted and without a row",
    () =>
      Effect.gen(function* () {
        const running = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const left = yield* Deferred.make<Answer>();
        const lingers = (close: Effect.Effect<void>) =>
          Deferred.await(running).pipe(
            Effect.andThen(close),
            Effect.andThen(Effect.never),
            Effect.onInterrupt(() =>
              Deferred.succeed(release, undefined).pipe(Effect.andThen(Deferred.await(left))),
            ),
          );
        const lines = yield* shutdown({
          answers: [reply(call("c1", "leaver_run", { action: "slow_wait" })), reply(text("Done."))],
          plugins: (close) => [held(running, release), leaver(lingers(close), Effect.void, left)],
        });
        expect(yield* Deferred.await(left)).toStrictEqual(cutOff);
        expect(lines).toStrictEqual([
          "input Print a test page.",
          "run-start",
          "Reply c1:leaver_run",
        ]);
      }),
  );
});
