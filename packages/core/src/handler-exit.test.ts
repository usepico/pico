import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as TestClock from "effect/testing/TestClock";
import { Action, Delegate, Hooks, Plugin, Sessions, Transcript } from "@pico/plugin-api";
import { s1 } from "../test/conversation.ts";
import { leaver, noting, session } from "../test/delegated.ts";
import { input } from "../test/fixtures.ts";
import { probe } from "../test/probe.ts";
import { type Answer, script } from "../test/script.ts";
import { call, linesOf, reply, runEnds, text, transcriptOnce } from "../test/scripted.ts";
import { shutdown } from "../test/shutdown.ts";

const Tidy = Plugin.api("test/tidy", {
  actions: {
    wait: Action.command({
      description: "Wait until stopped, then tidy up for two seconds.",
      expose: "eager",
      output: Schema.Struct({}),
    }),
  },
});

const tidy = (waiting: Deferred.Deferred<void>, tidying: Deferred.Deferred<void>) =>
  Plugin.define(Tidy, {
    setup: () =>
      Effect.succeed({
        wait: {
          run: () =>
            Deferred.succeed(waiting, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() =>
                Deferred.succeed(tidying, undefined).pipe(
                  Effect.andThen(Effect.sleep("2 seconds")),
                ),
              ),
              Effect.as({}),
            ),
        },
      }),
  });

const Watch = Plugin.api("test/watch", {
  actions: {
    run: Action.command({
      description: "Call tidy_wait by name with a one-second timeout.",
      expose: "eager",
      delegates: true,
      timeout: Duration.seconds(2),
      input: Schema.Struct({ detached: Schema.Boolean }),
      output: Schema.Struct({}),
    }),
  },
});

const watch = (answered: Deferred.Deferred<string>) =>
  Plugin.define(Watch, {
    setup: () =>
      Effect.succeed({
        run: {
          run: ({ detached }) => {
            const named = Delegate.call("tidy_wait", {}, { timeout: Duration.seconds(1) }).pipe(
              Effect.flatMap(({ text: body }) => Deferred.succeed(answered, body)),
            );
            return (
              detached
                ? Effect.andThen(Effect.forkDetach(named, { startImmediately: true }), Effect.never)
                : named
            ).pipe(Effect.as({}));
          },
        },
      }),
  });

describe("a delegated call still cleaning up after its own timeout when its parent's timeout ends", () => {
  it.effect.each(["awaited", "detached"] as const)(
    "is cut off by its parent, interrupted and without a row (%s)",
    (form) =>
      Effect.gen(function* () {
        const waiting = yield* Deferred.make<void>();
        const tidying = yield* Deferred.make<void>();
        const answered = yield* Deferred.make<string>();
        const { plugins } = yield* session(
          [reply(call("c1", "watch_run", { detached: form === "detached" })), reply(text("Done."))],
          [tidy(waiting, tidying), watch(answered)],
        );
        const lines = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Print a test page."));
          yield* Deferred.await(waiting);
          yield* TestClock.adjust("1 second");
          yield* Deferred.await(tidying);
          yield* TestClock.adjust("1 second");
          yield* TestClock.adjust("1 second");
          return linesOf(yield* transcriptOnce(s1, runEnds(1)));
        }).pipe(Effect.provide(probe({ plugins })));
        const answer = (yield* Deferred.isDone(answered))
          ? yield* Deferred.await(answered)
          : "no answer";
        expect({ answer, lines }).toStrictEqual({
          answer:
            form === "detached"
              ? "interrupted: tidy_wait ended with its parent call c1"
              : "no answer",
          lines: [
            "input Print a test page.",
            "run-start",
            "Reply c1:watch_run",
            "result c1 timeout: watch_run ran longer than 2s; it may or may not have taken effect",
            "Reply Done.",
            "run-end Done",
          ],
        });
      }),
  );
});

const Held = Plugin.api("test/held", {
  actions: {
    wait: Action.command({
      description: "Wait until released.",
      expose: "eager",
      output: Schema.Struct({}),
    }),
  },
});

const held = (running: Deferred.Deferred<void>, release: Deferred.Deferred<void>) =>
  Plugin.define(Held, {
    setup: () =>
      Effect.succeed({
        wait: {
          run: () =>
            Deferred.succeed(running, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.as({}),
            ),
        },
      }),
  });

describe("a delegated call in a fiber of its own", () => {
  it.effect("ends when its parent's handler returns, before the parent's output is encoded", () =>
    Effect.gen(function* () {
      const running = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const encoding = yield* Deferred.make<void>();
      const encoded = yield* Deferred.make<void>();
      const left = yield* Deferred.make<Answer>();
      const Note = Schema.String.pipe(
        Schema.decodeTo(
          Schema.String,
          SchemaTransformation.transformEffect({
            decode: (note) => Effect.succeed(note),
            encode: (note) =>
              Deferred.succeed(encoding, undefined).pipe(
                Effect.andThen(Deferred.await(encoded)),
                Effect.as(note),
              ),
          }),
        ),
      );
      const Hand = Plugin.api("test/hand", {
        actions: {
          run: Action.command({
            description: "Start a call by name, then return once it runs.",
            expose: "eager",
            delegates: true,
            output: Schema.Struct({ note: Note }),
          }),
        },
      });
      const hand = Plugin.define(Hand, {
        setup: () =>
          Effect.succeed({
            run: {
              run: () =>
                Effect.forkDetach(
                  Effect.flatMap(Delegate.call("held_wait", {}), (answer) =>
                    Deferred.succeed(left, answer),
                  ),
                  { startImmediately: true },
                ).pipe(Effect.andThen(Deferred.await(running)), Effect.as({ note: "printed" })),
            },
          }),
      });
      const { plugins } = yield* session(
        [reply(call("c1", "hand_run", {})), reply(text("Done."))],
        [held(running, release), hand],
      );
      const lines = yield* Effect.gen(function* () {
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        yield* Sessions.send(s1, input("N1", "Print a test page."));
        yield* Deferred.await(encoding);
        yield* Deferred.succeed(release, undefined);
        yield* Deferred.await(left);
        yield* Deferred.succeed(encoded, undefined);
        return linesOf(yield* transcriptOnce(s1, runEnds(1)));
      }).pipe(Effect.provide(probe({ plugins })));
      const ended = "held_wait ended with its parent call c1";
      expect({ answer: yield* Deferred.await(left), lines }).toStrictEqual({
        answer: {
          outcome: { _tag: "Failure", code: "interrupted", message: ended },
          text: `interrupted: ${ended}`,
        },
        lines: [
          "input Print a test page.",
          "run-start",
          "Reply c1:hand_run",
          'result c1 {"note":"printed"}',
          "Reply Done.",
          "run-end Done",
        ],
      });
    }),
  );

  it.effect(
    "whose handler returned before its parent did hands back the outcome its row records",
    () =>
      Effect.gen(function* () {
        const encoding = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const left = yield* Deferred.make<Answer>();
        const { plugins } = yield* session(
          [
            reply(call("c1", "leaver_run", { action: "notes_print" })),
            Effect.as(Deferred.await(left), reply(text("Done."))),
          ],
          [
            noting(
              Deferred.succeed(encoding, undefined).pipe(Effect.andThen(Deferred.await(release))),
            ),
            leaver(Deferred.await(encoding), Effect.void, left),
          ],
        );
        const lines = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Print a test page."));
          yield* transcriptOnce(s1, (entries) => entries.at(-1)?.kind === "action-result");
          yield* Deferred.succeed(release, undefined);
          return linesOf(yield* transcriptOnce(s1, runEnds(1)));
        }).pipe(Effect.provide(probe({ plugins })));
        expect({ answer: yield* Deferred.await(left), lines: lines.slice(2) }).toStrictEqual({
          answer: {
            outcome: { _tag: "Success", output: { note: "printed" } },
            text: '{"note":"printed"}',
          },
          lines: [
            "Reply c1:leaver_run",
            "result c1 {}",
            'nested c1/1 of c1 notes_print {} => {"note":"printed"}',
            "Reply Done.",
            "run-end Done",
          ],
        });
      }),
  );
});

const Timed = Plugin.api("test/timed", {
  actions: {
    print: Action.command({
      description: "Print a test page within a minute.",
      expose: "eager",
      timeout: Duration.minutes(1),
      output: Schema.Struct({}),
    }),
  },
});

const settle = Effect.repeat(Effect.yieldNow, { times: 100 });

const closesAt = (running: Deferred.Deferred<void>, release: Deferred.Deferred<void>) => {
  let close: Effect.Effect<void> = Effect.void;
  const driver = Effect.forkChild(
    Deferred.await(running).pipe(
      Effect.andThen(Deferred.succeed(release, undefined)),
      Effect.andThen(Effect.suspend(() => close)),
    ),
    { startImmediately: true },
  );
  return { driver, closing: (given: Effect.Effect<void>) => void (close = given) };
};

describe("closing the core layer as a call ends", () => {
  it.effect("writes the result of a call whose handler returns after the close began", () =>
    Effect.gen(function* () {
      const running = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const { driver, closing } = closesAt(running, release);
      yield* driver;
      expect(
        yield* shutdown({
          answers: [reply(call("c1", "held_wait", {})), reply(text("Done."))],
          plugins: (close) => {
            closing(close);
            return [held(running, release)];
          },
        }),
      ).toStrictEqual([
        "input Print a test page.",
        "run-start",
        "Reply c1:held_wait",
        "result c1 {}",
      ]);
    }),
  );

  it.effect(
    "writes the rows of a delegated call and its parent whose handlers return after the close began",
    () =>
      Effect.gen(function* () {
        const running = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const { driver, closing } = closesAt(running, release);
        yield* driver;
        expect(
          yield* shutdown({
            answers: [
              reply(call("c1", "script_run", { steps: [{ action: "held_wait", input: {} }] })),
              reply(text("Done.")),
            ],
            plugins: (close) => {
              closing(close);
              return [held(running, release), script()];
            },
          }),
        ).toStrictEqual([
          "input Print a test page.",
          "run-start",
          "Reply c1:script_run",
          "nested c1/1 of c1 held_wait {} => {}",
          'result c1 [{"outcome":{"_tag":"Success","output":{}},"text":"{}"}]',
        ]);
      }),
  );

  it.effect("writes the result of a call whose output is still encoding when the close began", () =>
    Effect.gen(function* () {
      expect(
        yield* shutdown({
          answers: [reply(call("c1", "notes_print", {})), reply(text("Done."))],
          plugins: (close) => [noting(Effect.andThen(close, settle))],
        }),
      ).toStrictEqual([
        "input Print a test page.",
        "run-start",
        "Reply c1:notes_print",
        'result c1 {"note":"printed"}',
      ]);
    }),
  );

  it.effect(
    "writes the result of a call whose output encoding opens an interruptible region as the close begins",
    () =>
      Effect.gen(function* () {
        expect(
          yield* shutdown({
            answers: [reply(call("c1", "notes_print", {})), reply(text("Done."))],
            plugins: (close) => [noting(Effect.interruptible(Effect.andThen(close, settle)))],
          }),
        ).toStrictEqual([
          "input Print a test page.",
          "run-start",
          "Reply c1:notes_print",
          'result c1 {"note":"printed"}',
        ]);
      }),
  );

  it.effect(
    "writes the result of a call whose handler returned while a fiber it forked cleans up",
    () =>
      Effect.gen(function* () {
        const Forks = Plugin.api("test/forks", {
          actions: {
            print: Action.command({
              description: "Print a test page and leave a fiber watching the printer.",
              expose: "eager",
              output: Schema.Struct({}),
            }),
          },
        });
        const forks = (close: Effect.Effect<void>) =>
          Plugin.define(Forks, {
            setup: () =>
              Effect.succeed({
                print: {
                  run: () =>
                    Effect.forkChild(
                      Effect.onInterrupt(Effect.never, () => Effect.andThen(close, settle)),
                      { startImmediately: true },
                    ).pipe(Effect.as({})),
                },
              }),
          });
        expect(
          yield* shutdown({
            answers: [reply(call("c1", "forks_print", {})), reply(text("Done."))],
            plugins: (close) => [forks(close)],
          }),
        ).toStrictEqual([
          "input Print a test page.",
          "run-start",
          "Reply c1:forks_print",
          "result c1 {}",
        ]);
      }),
  );

  it.effect(
    "writes the row of a delegated call whose output is still encoding when the close began",
    () =>
      Effect.gen(function* () {
        expect(
          yield* shutdown({
            answers: [
              reply(call("c1", "script_run", { steps: [{ action: "notes_print", input: {} }] })),
              reply(text("Done.")),
            ],
            plugins: (close) => [noting(Effect.andThen(close, settle)), script()],
          }),
        ).toStrictEqual([
          "input Print a test page.",
          "run-start",
          "Reply c1:script_run",
          'nested c1/1 of c1 notes_print {} => {"note":"printed"}',
        ]);
      }),
  );

  it.effect("writes nothing for a call the close stops while its action.call handlers decide", () =>
    Effect.gen(function* () {
      const ran = yield* Deferred.make<void>();
      const Guard = Plugin.api("test/guard", {});
      const guard = (close: Effect.Effect<void>) =>
        Plugin.define(Guard, {
          setup: () =>
            Hooks.actionCall.on({ _tag: "Eq", target: "/action", is: "held_wait" }, () =>
              Effect.andThen(close, Effect.never),
            ),
        });
      expect(
        yield* shutdown({
          answers: [reply(call("c1", "held_wait", {})), reply(text("Done."))],
          plugins: (close) => [held(ran, ran), guard(close)],
        }),
      ).toStrictEqual(["input Print a test page.", "run-start", "Reply c1:held_wait"]);
      expect(yield* Deferred.isDone(ran)).toBe(false);
    }),
  );

  it.effect("writes nothing for a timed-out call the close stops while its handler cleans up", () =>
    Effect.gen(function* () {
      const running = yield* Deferred.make<void>();
      const cleaning = yield* Deferred.make<void>();
      const cleaned = yield* Deferred.make<void>();
      let close: Effect.Effect<void> = Effect.void;
      yield* Effect.forkChild(
        Effect.gen(function* () {
          yield* Deferred.await(running);
          yield* TestClock.adjust("1 minute");
          yield* Deferred.await(cleaning);
          yield* close;
          yield* settle;
          yield* Deferred.succeed(cleaned, undefined);
        }),
      );
      const timed = Plugin.define(Timed, {
        setup: () =>
          Effect.succeed({
            print: {
              run: () =>
                Deferred.succeed(running, undefined).pipe(
                  Effect.andThen(Effect.never),
                  Effect.onInterrupt(() =>
                    Deferred.succeed(cleaning, undefined).pipe(
                      Effect.andThen(Deferred.await(cleaned)),
                    ),
                  ),
                ),
            },
          }),
      });
      expect(
        yield* shutdown({
          answers: [reply(call("c1", "timed_print", {})), reply(text("Done."))],
          plugins: (closing) => {
            close = closing;
            return [timed];
          },
        }),
      ).toStrictEqual(["input Print a test page.", "run-start", "Reply c1:timed_print"]);
    }),
  );
});

describe("a call whose handler returned before its run closed", () => {
  it.effect.each(["interrupt", "delete"] as const)(
    "has only the result the %s leaves, as the write of its own is refused",
    (close) =>
      Effect.gen(function* () {
        const encoding = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const { plugins } = yield* session(
          [reply(call("c1", "notes_print", {})), reply(text("Done."))],
          [
            noting(
              Deferred.succeed(encoding, undefined).pipe(Effect.andThen(Deferred.await(release))),
            ),
          ],
        );
        const lines = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Print a test page."));
          yield* Deferred.await(encoding);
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
        }).pipe(Effect.provide(probe({ plugins })));
        expect(lines).toStrictEqual(
          close === "interrupt"
            ? [
                "input Print a test page.",
                "run-start",
                "Reply c1:notes_print",
                "result c1 interrupted: the run ended before this call's result was written",
                "run-end Interrupted",
              ]
            : [],
        );
      }),
  );
});

describe("a delegated call whose handler interrupts itself", () => {
  it.effect("hands back interrupted and writes no row", () =>
    Effect.gen(function* () {
      const Quit = Plugin.api("test/quit", {
        actions: {
          now: Action.command({
            description: "Give up at once.",
            expose: "eager",
            output: Schema.Struct({}),
          }),
        },
      });
      const quit = Plugin.define(Quit, {
        setup: () => Effect.succeed({ now: { run: () => Effect.interrupt } }),
      });
      const { plugins } = yield* session(
        [
          reply(call("c1", "script_run", { steps: [{ action: "quit_now", input: {} }] })),
          reply(text("Done.")),
        ],
        [quit, script()],
      );
      const lines = yield* Effect.gen(function* () {
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        yield* Sessions.send(s1, input("N1", "Print a test page."));
        return linesOf(yield* transcriptOnce(s1, runEnds(1)));
      }).pipe(Effect.provide(probe({ plugins })));
      const quitted = "quit_now was interrupted";
      expect(lines.slice(2)).toStrictEqual([
        "Reply c1:script_run",
        `result c1 [{"outcome":{"_tag":"Failure","code":"interrupted","message":"${quitted}"},"text":"interrupted: ${quitted}"}]`,
        "Reply Done.",
        "run-end Done",
      ]);
    }),
  );
});
