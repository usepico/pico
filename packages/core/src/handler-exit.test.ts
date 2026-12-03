import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as TestClock from "effect/testing/TestClock";
import { Action, Delegate, Plugin, Sessions } from "@pico/plugin-api";
import { s1 } from "../test/conversation.ts";
import { session } from "../test/delegated.ts";
import { input } from "../test/fixtures.ts";
import { probe } from "../test/probe.ts";
import type { Answer } from "../test/script.ts";
import { call, linesOf, reply, runEnds, text, transcriptOnce } from "../test/scripted.ts";

const Tidy = Plugin.api("test/tidy", {
  actions: {
    wait: Action.command({
      description: "Wait until stopped, then tidy up for two seconds.",
      expose: "eager",
      input: Schema.Struct({}),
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
      input: Schema.Struct({}),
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
            input: Schema.Struct({}),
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
});
