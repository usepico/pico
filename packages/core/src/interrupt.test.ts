import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Scheduler from "effect/Scheduler";
import * as Schema from "effect/Schema";
import {
  Action,
  type Entry,
  Hooks,
  Lifecycle,
  Plugin,
  Sessions,
  Transcript,
} from "@pico/plugin-api";
import { errors, s1 } from "../test/conversation.ts";
import { control } from "../test/control.ts";
import { input, sessionId, tempFile } from "../test/fixtures.ts";
import { printer } from "../test/printer.ts";
import { probe } from "../test/probe.ts";
import {
  call,
  linesOf,
  models,
  reply,
  runEnds,
  scripted,
  text,
  transcriptOnce,
} from "../test/scripted.ts";

const interrupted = "result c1 interrupted: the run ended before this call's result was written";

const has = (line: string) => (entries: ReadonlyArray<Entry>) => linesOf(entries).includes(line);

const Budget = Plugin.api("test/budget", {});
const stopsAt = (kind: Entry["kind"]) =>
  Plugin.define(Budget, {
    setup: () =>
      Hooks.context({
        init: (context) => Effect.succeed(context),
        entry: (context, entry) =>
          entry.kind === kind
            ? Effect.as(Sessions.interrupt(context.session.id), context)
            : Effect.succeed(context),
      }),
  });

describe("Sessions.interrupt", () => {
  it.effect(
    "closes the run before it waits for the run's fiber, so an input sent meanwhile starts a new run, while an input sent before it and the action's late result are dropped",
    () =>
      Effect.gen(function* () {
        const printing = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const returned = yield* Ref.make(false);
        const provider = yield* scripted();
        yield* provider.answer(
          reply(call("c1", "printer_print", {})),
          reply(text("Printing in colour.")),
        );
        const slow = printer({
          print: Deferred.succeed(printing, undefined).pipe(
            Effect.andThen(
              Effect.uninterruptible(
                Deferred.await(release).pipe(Effect.andThen(Ref.set(returned, true))),
              ),
            ),
            Effect.as({ pages: 1 }),
          ),
        });
        const { waited, entries } = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Print a test page."));
          yield* Deferred.await(printing);
          yield* Sessions.send(s1, input("N2", "Use the other tray."));
          const interrupting = yield* Effect.forkChild(Sessions.interrupt(s1));
          yield* transcriptOnce(s1, has("run-end Interrupted"));
          yield* Sessions.send(s1, input("N3", "Print it in colour instead."));
          yield* transcriptOnce(s1, runEnds(2));
          const waited = interrupting.pollUnsafe() === undefined;
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(interrupting);
          return { waited, entries: yield* Transcript.read(s1) };
        }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models(), slow] })));
        expect(linesOf(entries)).toStrictEqual([
          "input Print a test page.",
          "run-start",
          "Reply c1:printer_print",
          "input Use the other tray.",
          interrupted,
          "run-end Interrupted",
          "input Print it in colour instead.",
          "run-start",
          "Reply Printing in colour.",
          "run-end Done",
        ]);
        expect(waited).toBe(true);
        expect(yield* Ref.get(returned)).toBe(true);
      }),
  );

  it.effect("closes a run open in pico.db that has no fiber, so the next send starts a run", () =>
    errors((logs) =>
      Effect.gen(function* () {
        const database = yield* tempFile;
        const provider = yield* scripted();
        yield* provider.answer(reply(text("Yes.")), reply(text("The scanner is back too.")));
        const entries = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          const raw = new Database(database);
          raw.run(`
            CREATE TRIGGER no_run_end BEFORE INSERT ON entries WHEN NEW.kind = 'run-end'
            BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END
          `);
          yield* Sessions.send(s1, input("N1", "Is the printer back?"));
          yield* transcriptOnce(s1, () => logs.length > 0);
          raw.run("DROP TRIGGER no_run_end");
          raw.close();
          yield* Sessions.interrupt(s1);
          yield* Sessions.send(s1, input("N2", "And the scanner?"));
          return yield* transcriptOnce(s1, runEnds(2));
        }).pipe(Effect.provide(probe({ database, plugins: [provider.plugin, models()] })));
        expect(linesOf(entries)).toStrictEqual([
          "input Is the printer back?",
          "run-start",
          "Reply Yes.",
          "run-end Interrupted",
          "input And the scanner?",
          "run-start",
          "Reply The scanner is back too.",
          "run-end Done",
        ]);
      }),
    ),
  );

  it.effect(
    "whose run-end fails to write keeps none of its interrupted results, and a later interrupt closes the run",
    () =>
      Effect.gen(function* () {
        const database = yield* tempFile;
        const printing = yield* Deferred.make<void>();
        const provider = yield* scripted();
        yield* provider.answer(reply(call("c1", "printer_print", {})));
        const stuck = printer({
          print: Deferred.succeed(printing, undefined).pipe(Effect.andThen(Effect.never)),
        });
        const { failed, kept, closed } = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Print a test page."));
          yield* Deferred.await(printing);
          const raw = new Database(database);
          raw.run(`
            CREATE TRIGGER no_run_end BEFORE INSERT ON entries WHEN NEW.kind = 'run-end'
            BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END
          `);
          const failed = yield* Effect.exit(Sessions.interrupt(s1));
          const kept = linesOf(yield* Transcript.read(s1));
          raw.run("DROP TRIGGER no_run_end");
          raw.close();
          yield* Sessions.interrupt(s1);
          return { failed, kept, closed: linesOf(yield* Transcript.read(s1)) };
        }).pipe(Effect.provide(probe({ database, plugins: [provider.plugin, models(), stuck] })));
        expect(Exit.isFailure(failed)).toBe(true);
        const open = ["input Print a test page.", "run-start", "Reply c1:printer_print"];
        expect({ kept, closed }).toStrictEqual({
          kept: open,
          closed: [...open, interrupted, "run-end Interrupted"],
        });
      }),
  );

  it.effect(
    "and Sessions.delete of a missing session, or a session with no open run, do nothing",
    () =>
      Effect.gen(function* () {
        const provider = yield* scripted();
        yield* provider.answer(reply(text("Yes.")));
        const { before, after, exists } = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Is the printer back?"));
          const before = yield* transcriptOnce(s1, runEnds(1));
          const missing = sessionId("S9");
          yield* Sessions.interrupt(s1);
          yield* Sessions.interrupt(missing);
          yield* Sessions.delete(missing);
          return {
            before,
            after: yield* Transcript.read(s1),
            exists: [yield* Sessions.exists(s1), yield* Sessions.exists(missing)],
          };
        }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models()] })));
        expect(after).toStrictEqual(before);
        expect(exists).toStrictEqual([true, false]);
      }),
  );

  it.effect(
    "called by an action in the run it targets returns, and the run ends Interrupted with that call interrupted and no error logged",
    () =>
      errors((logs) =>
        Effect.gen(function* () {
          const returned = yield* Deferred.make<void>();
          const provider = yield* scripted();
          yield* provider.answer(reply(call("c1", "control_interrupt", { session: s1 })));
          const stopper = control(() => Deferred.succeed(returned, undefined));
          const entries = yield* Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/work/S1" });
            yield* Sessions.send(s1, input("N1", "Stop what you are doing."));
            yield* Deferred.await(returned);
            yield* Effect.repeat(Effect.yieldNow, { times: 50 });
            return yield* Transcript.read(s1);
          }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models(), stopper] })));
          expect(linesOf(entries)).toStrictEqual([
            "input Stop what you are doing.",
            "run-start",
            "Reply c1:control_interrupt",
            interrupted,
            "run-end Interrupted",
          ]);
          expect(logs).toStrictEqual([]);
        }),
      ),
  );

  it.effect(
    "called by two runs on each other returns or stops in both, with both runs Interrupted",
    () =>
      Effect.gen(function* () {
        const s2 = sessionId("S2");
        const [ready1, ready2, exited1, exited2] = [
          yield* Deferred.make<void>(),
          yield* Deferred.make<void>(),
          yield* Deferred.make<void>(),
          yield* Deferred.make<void>(),
        ];
        const sides = {
          first: { ready: ready1, waits: ready2, exited: exited1, other: s2 },
          second: { ready: ready2, waits: ready1, exited: exited2, other: s1 },
        };
        const Cross = Plugin.api("test/cross", {
          actions: {
            stop: Action.command({
              description: "Stop the other session once both are here.",
              expose: "eager",
              session: true,
              input: Schema.Struct({}),
              output: Schema.Struct({}),
            }),
          },
        });
        const cross = Plugin.define(Cross, {
          setup: () =>
            Effect.succeed({
              stop: {
                run: (_input, { session }) => {
                  const side = session === s1 ? sides.first : sides.second;
                  return Deferred.succeed(side.ready, undefined).pipe(
                    Effect.andThen(Deferred.await(side.waits)),
                    Effect.andThen(Sessions.interrupt(side.other)),
                    Effect.uninterruptible,
                    Effect.ensuring(Deferred.succeed(side.exited, undefined)),
                    Effect.as({}),
                  );
                },
              },
            }),
        });
        const provider = yield* scripted();
        yield* provider.answer(
          reply(call("c1", "cross_stop", {})),
          reply(call("c1", "cross_stop", {})),
        );
        const lines = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.create({ id: s2, cwd: "/work/S2" });
          yield* Sessions.send(s1, input("N1", "Stop the scanner."));
          yield* Sessions.send(s2, input("M1", "Stop the printer."));
          for (let polls = 0; polls < 1000; polls++) {
            if ((yield* Deferred.isDone(exited1)) && (yield* Deferred.isDone(exited2))) break;
            yield* Effect.yieldNow;
          }
          return {
            exited: [yield* Deferred.isDone(exited1), yield* Deferred.isDone(exited2)],
            ends: [
              linesOf(yield* transcriptOnce(s1, runEnds(1))).at(-1),
              linesOf(yield* transcriptOnce(s2, runEnds(1))).at(-1),
            ],
          };
        }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models(), cross] })));
        expect(lines).toStrictEqual({
          exited: [true, true],
          ends: ["run-end Interrupted", "run-end Interrupted"],
        });
      }),
  );

  it.effect(
    "called during the run's model call by the provider ends the run Interrupted and drops that call's result",
    () =>
      Effect.gen(function* () {
        const provider = yield* scripted();
        yield* provider.answer(
          Sessions.interrupt(s1).pipe(Effect.as(reply(text("Yes.")))),
          reply(text("Unused.")),
        );
        const entries = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Is the printer back?"));
          yield* transcriptOnce(s1, runEnds(1));
          yield* Effect.repeat(Effect.yieldNow, { times: 50 });
          return yield* Transcript.read(s1);
        }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models()] })));
        expect(linesOf(entries)).toStrictEqual([
          "input Is the printer back?",
          "run-start",
          "run-end Interrupted",
        ]);
        expect(provider.received).toHaveLength(1);
      }),
  );

  it.effect(
    "called by a context hook of the run it targets ends the run Interrupted, and the run writes nothing more",
    () =>
      Effect.gen(function* () {
        const entries = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Is the printer back?"));
          yield* transcriptOnce(s1, runEnds(1));
          yield* Effect.repeat(Effect.yieldNow, { times: 50 });
          return yield* Transcript.read(s1);
        }).pipe(Effect.provide(probe({ plugins: [stopsAt("run-start")] })));
        expect(linesOf(entries)).toStrictEqual([
          "input Is the printer back?",
          "run-start",
          "run-end Interrupted",
        ]);
      }),
  );

  it.effect(
    "called by a context hook as it applies the run-start ends the run Interrupted before its model call, and the run writes nothing more",
    () =>
      Effect.gen(function* () {
        const provider = yield* scripted();
        yield* provider.answer(reply(text("Yes.")));
        const entries = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Is the printer back?"));
          yield* transcriptOnce(s1, runEnds(1));
          yield* Effect.repeat(Effect.yieldNow, { times: 50 });
          return yield* Transcript.read(s1);
        }).pipe(
          Effect.provide(probe({ plugins: [provider.plugin, models(), stopsAt("run-start")] })),
        );
        expect(linesOf(entries)).toStrictEqual([
          "input Is the printer back?",
          "run-start",
          "run-end Interrupted",
        ]);
        expect(provider.received).toHaveLength(0);
      }),
  );

  it.effect(
    "called by a context hook as it applies a Reply ends the run Interrupted before any of that Reply's calls runs",
    () =>
      Effect.gen(function* () {
        const printed = yield* Ref.make(0);
        const counted = printer({
          print: Effect.as(
            Ref.update(printed, (count) => count + 1),
            { pages: 1 },
          ),
        });
        const provider = yield* scripted();
        yield* provider.answer(reply(call("c1", "printer_print", {})), reply(text("Printed.")));
        const entries = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Print a test page."));
          yield* transcriptOnce(s1, runEnds(1));
          yield* Effect.repeat(Effect.yieldNow, { times: 50 });
          return yield* Transcript.read(s1);
        }).pipe(
          Effect.provide(
            probe({ plugins: [provider.plugin, models(), counted, stopsAt("model-result")] }),
          ),
        );
        expect(linesOf(entries)).toStrictEqual([
          "input Print a test page.",
          "run-start",
          "Reply c1:printer_print",
          interrupted,
          "run-end Interrupted",
        ]);
        expect(yield* Ref.get(printed)).toBe(0);
      }),
  );

  it.effect(
    "called by afterStartup work that an action of the run registered stops that run and waits for it",
    () =>
      Effect.gen(function* () {
        const lifecycle = yield* Deferred.make<Lifecycle["Service"]>();
        const workReturned = yield* Deferred.make<void>();
        const handlerFinished = yield* Ref.make(false);
        const Later = Plugin.api("test/later", {
          actions: {
            stop: Action.command({
              description: "Stop this session from background work.",
              expose: "eager",
              session: true,
              input: Schema.Struct({}),
              output: Schema.Struct({}),
            }),
          },
        });
        const later = Plugin.define(Later, {
          setup: () =>
            Effect.gen(function* () {
              yield* Deferred.succeed(lifecycle, yield* Lifecycle);
              return {
                stop: {
                  run: (_input, { session }) =>
                    Effect.gen(function* () {
                      yield* (yield* Deferred.await(lifecycle)).afterStartup(
                        Sessions.interrupt(session).pipe(
                          Effect.andThen(Deferred.succeed(workReturned, undefined)),
                        ),
                      );
                      yield* Deferred.await(workReturned);
                      yield* Ref.set(handlerFinished, true);
                      return {};
                    }),
                },
              };
            }),
        });
        const provider = yield* scripted();
        yield* provider.answer(reply(call("c1", "later_stop", {})));
        const entries = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Stop in the background."));
          yield* Deferred.await(workReturned);
          yield* Effect.repeat(Effect.yieldNow, { times: 50 });
          return yield* Transcript.read(s1);
        }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models(), later] })));
        expect(linesOf(entries)).toStrictEqual([
          "input Stop in the background.",
          "run-start",
          "Reply c1:later_stop",
          "result c1 interrupted: the run ended before this call's result was written",
          "run-end Interrupted",
        ]);
        expect(yield* Ref.get(handlerFinished)).toBe(false);
      }),
  );

  it.effect(
    "right after a send, whatever step the send is at, returns only once the run it closed has stopped",
    () =>
      Effect.gen(function* () {
        const shapes = new Set<string>();
        let sentFirst = false;
        for (let delay = 0; !sentFirst; delay++) {
          const provider = yield* scripted();
          yield* provider.answer(reply(text("Yes.")));
          const { calls, lines } = yield* Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/work/S1" });
            const sending = yield* Effect.forkChild(
              Sessions.send(s1, input("N1", "Is the printer back?")),
            );
            yield* Effect.repeat(Effect.yieldNow, { times: delay });
            sentFirst = sending.pollUnsafe() !== undefined;
            yield* Sessions.interrupt(s1);
            const atReturn = provider.received.length;
            yield* Fiber.join(sending);
            const lines = linesOf(yield* transcriptOnce(s1, runEnds(1)));
            yield* Effect.repeat(Effect.yieldNow, { times: 50 });
            return { calls: provider.received.length - atReturn, lines };
          }).pipe(
            Effect.provide(probe({ plugins: [provider.plugin, models()] })),
            Effect.provideService(Scheduler.MaxOpsBeforeYield, 1),
          );
          const closed = lines.includes("run-end Interrupted");
          shapes.add(lines.join(" | "));
          if (closed) expect(calls).toBe(0);
        }
        expect(shapes).toContain("input Is the printer back? | run-start | run-end Interrupted");
      }),
  );
});
