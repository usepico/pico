import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Scheduler from "effect/Scheduler";
import { type Entry, Sessions, Transcript } from "@pico/plugin-api";
import { conversation, firstRun, s1 } from "../test/conversation.ts";
import { input, sessionId, tempFile, withMillis } from "../test/fixtures.ts";
import { probe } from "../test/probe.ts";
import {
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

describe("Sessions.send", () => {
  it.effect("wakes one run for two inputs sent at once, and returns before the run ends", () =>
    Effect.gen(function* () {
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
        const sent = yield* Effect.all(
          [
            Sessions.send(s1, input("N1", "Is the printer back?")),
            Sessions.send(s1, input("N2", "And the scanner?")),
          ],
          { concurrency: "unbounded" },
        ).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1));
        yield* Deferred.await(asked);
        const before = yield* Transcript.read(s1);
        expect(
          before.filter((entry) => entry.kind === "input").map((entry) => entry.seq),
        ).toStrictEqual(sent.toSorted((a, b) => a - b));
        yield* Deferred.succeed(release, undefined);
        return { before, after: yield* transcriptOnce(s1, settled) };
      }).pipe(Effect.provide(layer));
      expect(before.filter((entry) => entry.kind === "run-start")).toHaveLength(1);
      expect(runStartsBetweenRunEnds(after)).toBe(true);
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

  it.effect("of an input id the session already has returns its first seq and starts no run", () =>
    Effect.gen(function* () {
      const { layer } = yield* conversation([reply(text("Yes.")), reply(text("Again."))]);
      const { first, again, entries } = yield* Effect.gen(function* () {
        const entries = yield* firstRun;
        const again = yield* Sessions.send(s1, input("N1", "Is the printer back yet?"));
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
    "interrupted at any step writes its input only with a run, so a retry of the input settles",
    () =>
      Effect.gen(function* () {
        let returned = false;
        for (let steps = 0; !returned; steps++) {
          const { layer } = yield* conversation([reply(text("Yes."))]);
          const stepping = Layer.provide(layer, Layer.succeed(Scheduler.MaxOpsBeforeYield, 1));
          const entries = yield* Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/work/S1" });
            const sending = yield* Effect.forkChild(
              Sessions.send(s1, input("N1", "Is the printer back?")),
            );
            yield* Effect.repeat(Effect.yieldNow, { times: steps });
            yield* Fiber.interrupt(sending);
            returned = Exit.isSuccess(yield* Fiber.await(sending));
            yield* Sessions.send(s1, input("N1", "Is the printer back?"));
            return yield* transcriptOnce(s1, settled);
          }).pipe(Effect.provide(stepping));
          expect(linesOf(entries)).toStrictEqual([
            "input Is the printer back?",
            "run-start",
            "Reply Yes.",
            "run-end Done",
          ]);
        }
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

  it.effect("to one session goes through while a run of another session holds its lock", () =>
    Effect.gen(function* () {
      const s2 = sessionId("S2");
      const reached = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const sinceReply = yield* Ref.make<number | undefined>(undefined);
      const { layer } = yield* conversation([
        Effect.as(Ref.set(sinceReply, 0), reply(text("Yes."))),
        reply(text("Yes.")),
      ]);
      const real = yield* Clock.Clock;
      const atRunEnd = withMillis(
        real,
        Ref.updateAndGet(sinceReply, (n) => (n === undefined ? n : n + 1)).pipe(
          Effect.flatMap((n) =>
            n === 2
              ? Deferred.succeed(reached, undefined).pipe(Effect.andThen(Deferred.await(release)))
              : Effect.void,
          ),
          Effect.andThen(real.currentTimeMillis),
        ),
      );
      const { first, second } = yield* Effect.gen(function* () {
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        yield* Sessions.create({ id: s2, cwd: "/work/S2" });
        yield* Sessions.send(s1, input("N1", "Is the printer back?"));
        yield* Deferred.await(reached);
        expect(linesOf(yield* Transcript.read(s1))).toStrictEqual([
          "input Is the printer back?",
          "run-start",
          "Reply Yes.",
        ]);
        const other = yield* Effect.forkChild(Sessions.send(s2, input("M1", "And the scanner?")));
        for (let polls = 0; polls < 100 && other.pollUnsafe() === undefined; polls++)
          yield* Effect.yieldNow;
        const passed = other.pollUnsafe() !== undefined;
        yield* Deferred.succeed(release, undefined);
        expect(passed).toBe(true);
        return {
          first: yield* transcriptOnce(s1, settled),
          second: yield* transcriptOnce(s2, settled),
        };
      }).pipe(Effect.provide(Layer.provide(layer, Layer.succeed(Clock.Clock, atRunEnd))));
      expect(linesOf(first)).toStrictEqual([
        "input Is the printer back?",
        "run-start",
        "Reply Yes.",
        "run-end Done",
      ]);
      expect(linesOf(second).slice(0, 2)).toStrictEqual(["input And the scanner?", "run-start"]);
    }),
  );
});
