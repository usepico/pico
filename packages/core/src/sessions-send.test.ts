import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as References from "effect/References";
import * as Scheduler from "effect/Scheduler";
import {
  type Entry,
  type HandlerServices,
  Hooks,
  InputConflict,
  Lifecycle,
  Plugin,
  Sessions,
  Transcript,
} from "@pico/plugin-api";
import { conversation, firstRun, s1 } from "../test/conversation.ts";
import { input, tempFile } from "../test/fixtures.ts";
import { probe } from "../test/probe.ts";
import {
  held,
  linesOf,
  models,
  reply,
  runEnds,
  scripted,
  text,
  transcriptOnce,
} from "../test/scripted.ts";

const settled = (entries: ReadonlyArray<Entry>) => {
  const last = entries.at(-1);
  const seen = entries.findLast((entry) => entry.kind === "model-result");
  return (
    last?.kind === "run-end" &&
    seen?.kind === "model-result" &&
    entries.every((entry) => entry.kind !== "input" || entry.seq <= seen.data.seen)
  );
};

const runStartsBetweenRunEnds = (entries: ReadonlyArray<Entry>) => {
  let open = false;
  for (const entry of entries) {
    if (entry.kind === "run-start") {
      if (open) return false;
      open = true;
    }
    if (entry.kind === "run-end") open = false;
  }
  return true;
};

const watch = () => {
  const seen = { loads: 0, stops: 0 };
  const plugin = Plugin.define(Plugin.api("test/loads", {}), {
    setup: () =>
      Hooks.context({
        init: (context) => Effect.sync(() => (seen.loads++, context)),
        entry: (context) => Effect.succeed(context),
      }),
  });
  const stops = Logger.make<unknown, void>(({ message }) => {
    const first = Array.isArray(message) ? message[0] : message;
    if (first === "the run stops: it is closed in pico.db") seen.stops++;
  });
  const observe = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provide(Logger.layer([stops])),
      Effect.provideService(References.MinimumLogLevel, "Debug"),
    );
  return { seen, plugin, observe };
};

describe("Sessions.send", () => {
  it.effect(
    "wakes one run for two inputs sent at once, whatever step the first send is at, and returns before the run ends",
    () =>
      Effect.gen(function* () {
        let afterFirst = false;
        for (let delay = 0; !afterFirst; delay++) {
          const asked = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          const { layer } = yield* conversation([
            Deferred.succeed(asked, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.as(reply(text("Yes."))),
            ),
            reply(text("Still yes.")),
          ]);
          const { before, after } = yield* Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/work/S1" });
            let returned = false;
            const first = yield* Effect.forkChild(
              Sessions.send(s1, input("N1", "Is the printer back?")).pipe(
                Effect.tap(() => Effect.sync(() => (returned = true))),
              ),
            );
            yield* Effect.repeat(Effect.yieldNow, { times: delay });
            afterFirst = returned;
            const second = yield* Sessions.send(s1, input("N2", "And the scanner?"));
            const sent = [yield* Fiber.join(first), second];
            yield* Deferred.await(asked);
            const before = yield* Transcript.read(s1);
            expect(
              before.filter((entry) => entry.kind === "input").map((entry) => entry.seq),
            ).toStrictEqual(sent.toSorted((a, b) => a - b));
            yield* Deferred.succeed(release, undefined);
            return { before, after: yield* transcriptOnce(s1, settled) };
          }).pipe(Effect.provide(layer), Effect.provideService(Scheduler.MaxOpsBeforeYield, 1));
          expect(before.filter((entry) => entry.kind === "run-start")).toHaveLength(1);
          expect(runStartsBetweenRunEnds(after)).toBe(true);
        }
      }),
  );

  it.effect(
    "starts the next run for an input that arrives while a run ends, whatever step the run is at",
    () =>
      Effect.gen(function* () {
        const shapes = new Set<string>();
        let after = false;
        for (let delay = 0; !after; delay++) {
          const { layer } = yield* conversation([reply(text("Yes.")), reply(text("Yes again."))]);
          const stepping = Layer.provide(layer, Layer.succeed(Scheduler.MaxOpsBeforeYield, 1));
          const entries = yield* Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/work/S1" });
            yield* Sessions.send(s1, input("N1", "Is the printer back?"));
            yield* Effect.repeat(Effect.yieldNow, { times: delay });
            yield* Sessions.send(s1, input("N2", "And the scanner?"));
            return yield* transcriptOnce(s1, settled);
          }).pipe(Effect.provide(stepping));
          expect(runStartsBetweenRunEnds(entries)).toBe(true);
          const lines = linesOf(entries);
          shapes.add(lines.join(" | "));
          after = lines.indexOf("input And the scanner?") > lines.indexOf("run-end Done");
        }
        const [n1, n2] = ["input Is the printer back?", "input And the scanner?"];
        const next = "run-start | Reply Yes again. | run-end Done";
        const whileEnding = `${n1} | run-start | Reply Yes. | ${n2} | run-end Done | ${next}`;
        expect([...shapes].filter((shape) => shape !== whileEnding)).toStrictEqual(
          [
            `${n1} | run-start | ${n2} | Reply Yes. | run-end Done`,
            `${n1} | run-start | ${n2} | Reply Yes. | run-end Done | ${next}`,
            `${n1} | run-start | Reply Yes. | run-end Done | ${n2} | ${next}`,
          ].filter((shape) => shapes.has(shape)),
        );
        expect(shapes.has(whileEnding)).toBe(true);
      }),
  );

  it.effect(
    "sent during a run's last model call starts exactly one next run, through its end",
    () =>
      Effect.gen(function* () {
        const asked = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const { layer } = yield* conversation([
          Deferred.succeed(asked, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.as(reply(text("Yes."))),
          ),
          reply(text("Yes again.")),
        ]);
        const entries = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Is the printer back?"));
          yield* Deferred.await(asked);
          yield* Sessions.send(s1, input("N2", "And the scanner?"));
          yield* Deferred.succeed(release, undefined);
          return yield* transcriptOnce(s1, settled);
        }).pipe(Effect.provide(layer));
        expect(linesOf(entries)).toStrictEqual([
          "input Is the printer back?",
          "run-start",
          "input And the scanner?",
          "Reply Yes.",
          "run-end Done",
          "run-start",
          "Reply Yes again.",
          "run-end Done",
        ]);
        expect(runStartsBetweenRunEnds(entries)).toBe(true);
      }),
  );

  it.effect("sent once the run-end is in the transcript starts a new run", () =>
    Effect.gen(function* () {
      const { layer } = yield* conversation([reply(text("Yes.")), reply(text("Yes again."))]);
      const entries = yield* Effect.gen(function* () {
        yield* firstRun;
        yield* Sessions.send(s1, input("N2", "And the scanner?"));
        return yield* transcriptOnce(s1, settled);
      }).pipe(Effect.provide(layer));
      expect(linesOf(entries)).toStrictEqual([
        "input Is the printer back?",
        "run-start",
        "Reply Yes.",
        "run-end Done",
        "input And the scanner?",
        "run-start",
        "Reply Yes again.",
        "run-end Done",
      ]);
      expect(runStartsBetweenRunEnds(entries)).toBe(true);
    }),
  );

  it.effect(
    "to a session whose run an earlier layer left open writes the input and starts no second run, so the resumed run answers it",
    () =>
      Effect.gen(function* () {
        const database = yield* tempFile;
        yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Is the printer back?"));
        }).pipe(Effect.provide(probe({ database, plugins: held })));
        const asked = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const provider = yield* scripted();
        yield* provider.answer(
          Deferred.succeed(asked, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.as(reply(text("Yes."))),
          ),
          reply(text("The scanner too.")),
        );
        const entries = yield* Effect.gen(function* () {
          yield* Deferred.await(asked);
          yield* Sessions.send(s1, input("N2", "And the scanner?"));
          yield* Deferred.succeed(release, undefined);
          return yield* transcriptOnce(s1, settled);
        }).pipe(Effect.provide(probe({ database, plugins: [provider.plugin, models()] })));
        expect(linesOf(entries)).toStrictEqual([
          "input Is the printer back?",
          "run-start",
          "resume",
          "input And the scanner?",
          "Reply Yes.",
          "run-end Done",
          "run-start",
          "Reply The scanner too.",
          "run-end Done",
        ]);
      }),
  );

  it.effect("of an input id the session already has returns its first seq and starts no run", () =>
    Effect.gen(function* () {
      const { layer } = yield* conversation([reply(text("Yes.")), reply(text("Again."))]);
      const { first, again, entries } = yield* Effect.gen(function* () {
        const entries = yield* firstRun;
        const again = yield* Sessions.send(s1, input("N1", "Is the printer back?"));
        yield* Effect.repeat(Effect.yieldNow, { times: 20 });
        return { first: entries[0]?.seq, again, entries: yield* Transcript.read(s1) };
      }).pipe(Effect.provide(layer));
      expect(again).toBe(first);
      expect(linesOf(entries)).toStrictEqual([
        "input Is the printer back?",
        "run-start",
        "Reply Yes.",
        "run-end Done",
      ]);
    }),
  );

  it.effect(
    "of an input id the session already has from another plugin fails with InputConflict and writes nothing",
    () =>
      Effect.gen(function* () {
        const other = yield* Deferred.make<Context.Context<HandlerServices>>();
        const sender = Plugin.define(Plugin.api("test/sender", {}), {
          setup: () =>
            Lifecycle.afterStartup(
              Effect.flatMap(Effect.context<HandlerServices>(), (services) =>
                Deferred.succeed(other, services),
              ),
            ),
        });
        const { conflict, senders } = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Is the printer back?"));
          const conflict = yield* Effect.flip(
            Sessions.send(s1, input("N1", "Is the printer back?")).pipe(
              Effect.provideContext(yield* Deferred.await(other)),
            ),
          );
          const senders = (yield* Transcript.read(s1)).flatMap((entry) =>
            entry.kind === "input" ? [entry.data.from] : [],
          );
          return { conflict, senders };
        }).pipe(Effect.provide(probe({ plugins: [...held, sender] })));
        expect(conflict).toStrictEqual(
          new InputConflict({ session: s1, input: input("N1", "").id }),
        );
        expect(senders).toStrictEqual(["test/probe"]);
      }),
  );

  it.effect(
    "interrupted at any step writes its input only with a run, so a retry of the input settles",
    () =>
      Effect.gen(function* () {
        const outcomes = new Set<string>();
        let returned = false;
        for (let steps = 0; !returned; steps++) {
          const { layer, provider } = yield* conversation([reply(text("Yes."))]);
          const watched = watch();
          const entries = yield* Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/work/S1" });
            // Only the send yields after every operation, so each yield below moves it exactly one step.
            const sending = yield* Effect.forkChild(
              Sessions.send(s1, input("N1", "Is the printer back?")).pipe(
                Effect.provideService(Scheduler.MaxOpsBeforeYield, 1),
              ),
            );
            yield* Effect.repeat(Effect.yieldNow, { times: steps });
            yield* Fiber.interrupt(sending);
            returned = Exit.isSuccess(yield* Fiber.await(sending));
            yield* Sessions.send(s1, input("N1", "Is the printer back?"));
            return yield* transcriptOnce(s1, settled);
          }).pipe(Effect.provide(layer), watched.observe);
          expect(linesOf(entries)).toStrictEqual([
            "input Is the printer back?",
            "run-start",
            "Reply Yes.",
            "run-end Done",
          ]);
          expect(provider.received).toHaveLength(1);
          outcomes.add(
            `${returned ? "returned" : "interrupted"}${watched.seen.stops > 0 ? ", its run stopped" : ""}`,
          );
        }
        expect(outcomes).toContain("interrupted, its run stopped");
      }),
  );

  it.effect(
    "interrupted at any step loads the session and calls the model only for an input it kept with a run, and a run whose run-start it rolled back stops",
    () =>
      Effect.gen(function* () {
        const outcomes = new Set<string>();
        let returned = false;
        for (let steps = 0; !returned; steps++) {
          const provider = yield* scripted();
          const watched = watch();
          const outcome = yield* Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/work/S1" });
            // Only the send yields after every operation, so each yield below moves it exactly one step.
            const sending = yield* Effect.forkChild(
              Sessions.send(s1, input("N1", "Is the printer back?")).pipe(
                Effect.provideService(Scheduler.MaxOpsBeforeYield, 1),
              ),
            );
            yield* Effect.repeat(Effect.yieldNow, { times: steps });
            yield* Fiber.interrupt(sending);
            returned = Exit.isSuccess(yield* Fiber.await(sending));
            yield* Effect.repeat(Effect.yieldNow, { times: 200 });
            const lines = linesOf(yield* Transcript.read(s1));
            return [
              `${lines.join(" | ")} => ${provider.received.length} model calls`,
              `${watched.seen.loads} loads`,
              ...(watched.seen.stops > 0 ? ["a run stopped"] : []),
            ].join(", ");
          }).pipe(
            Effect.provide(probe({ plugins: [provider.plugin, models(), watched.plugin] })),
            watched.observe,
          );
          outcomes.add(outcome);
        }
        const rolledBack = " => 0 model calls, 0 loads, a run stopped";
        const kept = "input Is the printer back? | run-start => 1 model calls, 1 loads";
        const allowed = [" => 0 model calls, 0 loads", rolledBack, kept];
        expect([...outcomes].filter((outcome) => !allowed.includes(outcome))).toStrictEqual([]);
        expect(outcomes).toContain(rolledBack);
        expect(outcomes).toContain(kept);
      }),
  );

  it.effect(
    "whose commit fails keeps no input, its run loads no session and runs no hook, and a retry of the input runs",
    () =>
      Effect.gen(function* () {
        const database = yield* tempFile;
        const provider = yield* scripted();
        yield* provider.answer(reply(text("Yes.")));
        const watched = watch();
        const { failed, before, stops, entries } = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          const raw = new Database(database);
          raw.run("CREATE TABLE commit_parent (id TEXT PRIMARY KEY)");
          raw.run(
            "CREATE TABLE commit_child (parent TEXT REFERENCES commit_parent(id) DEFERRABLE INITIALLY DEFERRED)",
          );
          raw.run(`
            CREATE TRIGGER no_commit AFTER INSERT ON entries WHEN NEW.kind = 'run-start'
            BEGIN INSERT INTO commit_child VALUES ('missing'); END
          `);
          const failed = yield* Effect.exit(Sessions.send(s1, input("N1", "Is the printer back?")));
          yield* Effect.yieldNow.pipe(Effect.repeat({ until: () => watched.seen.stops > 0 }));
          const before = { entries: yield* Transcript.read(s1), loads: watched.seen.loads };
          const stops = watched.seen.stops;
          raw.run("DROP TRIGGER no_commit");
          raw.close();
          yield* Sessions.send(s1, input("N1", "Is the printer back?"));
          return { failed, before, stops, entries: yield* transcriptOnce(s1, runEnds(1)) };
        }).pipe(
          Effect.provide(probe({ database, plugins: [provider.plugin, models(), watched.plugin] })),
          watched.observe,
        );
        expect(Exit.isFailure(failed)).toBe(true);
        expect(before).toStrictEqual({ entries: [], loads: 0 });
        expect(stops).toBe(1);
        expect(linesOf(entries)).toStrictEqual([
          "input Is the printer back?",
          "run-start",
          "Reply Yes.",
          "run-end Done",
        ]);
        expect(provider.received).toHaveLength(1);
      }),
  );

  it.effect(
    "whose commit fails while a second send waits calls the model once for the run-start the second send writes at the same seq, whatever step the first send is at",
    () =>
      Effect.gen(function* () {
        const outcomes = new Set<string>();
        let firstEnded = false;
        for (let steps = 0; !firstEnded; steps++) {
          const database = yield* tempFile;
          const provider = yield* scripted();
          const watched = watch();
          const outcome = yield* Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/work/S1" });
            const raw = new Database(database);
            raw.run("CREATE TABLE commit_parent (id TEXT PRIMARY KEY)");
            raw.run(
              "CREATE TABLE commit_child (parent TEXT REFERENCES commit_parent(id) DEFERRABLE INITIALLY DEFERRED)",
            );
            raw.run(`
              CREATE TRIGGER no_commit AFTER INSERT ON entries WHEN NEW.kind = 'run-start' AND EXISTS (
                SELECT 1 FROM entries WHERE seq = NEW.seq - 1 AND data LIKE '%Is the printer back?%'
              )
              BEGIN INSERT INTO commit_child VALUES ('missing'); END
            `);
            raw.close();
            const first = yield* Effect.forkChild(
              Sessions.send(s1, input("N1", "Is the printer back?")),
            );
            yield* Effect.repeat(Effect.yieldNow, { times: steps });
            firstEnded = first.pollUnsafe() !== undefined;
            const second = yield* Effect.forkChild(Sessions.send(s1, input("N2", "Never mind.")));
            const sent = [yield* Fiber.await(first), yield* Fiber.await(second)];
            yield* Effect.repeat(Effect.yieldNow, { times: 300 });
            const lines = linesOf(yield* Transcript.read(s1));
            return [
              `${lines.join(" | ")} => ${sent.map((exit) => (Exit.isSuccess(exit) ? "kept" : "failed")).join(", ")}`,
              `${provider.received.length} model calls`,
              ...(watched.seen.stops > 0 ? ["the first send's run stopped"] : []),
            ].join(", ");
          }).pipe(
            Effect.provide(
              probe({ database, plugins: [provider.plugin, models(), watched.plugin] }),
            ),
            watched.observe,
            Effect.provideService(Scheduler.MaxOpsBeforeYield, 1),
          );
          outcomes.add(outcome);
        }
        const replaced = "input Never mind. | run-start => failed, kept, 1 model calls";
        const stopped = `${replaced}, the first send's run stopped`;
        expect(outcomes).toStrictEqual(new Set([replaced, stopped]));
      }),
  );

  it.effect("whose run-start fails to write keeps no input, so a retry of the input runs", () =>
    Effect.gen(function* () {
      const database = yield* tempFile;
      const provider = yield* scripted();
      yield* provider.answer(reply(text("Yes.")));
      const { failed, entries } = yield* Effect.gen(function* () {
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        const raw = new Database(database);
        raw.run(`
          CREATE TRIGGER no_run_start BEFORE INSERT ON entries WHEN NEW.kind = 'run-start'
          BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END
        `);
        const failed = yield* Effect.exit(Sessions.send(s1, input("N1", "Is the printer back?")));
        expect(yield* Transcript.read(s1)).toStrictEqual([]);
        raw.run("DROP TRIGGER no_run_start");
        raw.close();
        yield* Sessions.send(s1, input("N1", "Is the printer back?"));
        return { failed, entries: yield* transcriptOnce(s1, runEnds(1)) };
      }).pipe(Effect.provide(probe({ database, plugins: [provider.plugin, models()] })));
      expect(Exit.isFailure(failed)).toBe(true);
      expect(linesOf(entries)).toStrictEqual([
        "input Is the printer back?",
        "run-start",
        "Reply Yes.",
        "run-end Done",
      ]);
    }),
  );
});
