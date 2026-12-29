import { Database } from "bun:sqlite";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { ActionFailed, Actions, Decision, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { SessionsApi } from "@usepico/sessions/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  archived,
  audit,
  boot,
  chatted,
  create,
  eventually,
  failureOf,
  type Home,
  record,
  removed,
  report,
  rowsOf,
  S1,
  scriptedModels,
  sessionsMounts,
  source,
  tempDir,
  used,
  writeEntries,
} from "../test/stats.ts";

const D = 5_000;
const kinds = ["input", "request", "run", "session", "tool"];
const allNull = Object.fromEntries(kinds.map((kind) => [kind, null]));
const allSince = (at: number) => Object.fromEntries(kinds.map((kind) => [kind, at]));

const since = (dir: string) =>
  Object.fromEntries(
    rowsOf(dir, "SELECT kind, since FROM complete_since ORDER BY kind").map((row) => [
      row.kind,
      row.since,
    ]),
  );

const chat = (models: Home["models"]) =>
  Effect.gen(function* () {
    yield* create();
    yield* chatted(models, used(1));
    yield* report();
  });

const deleteAt = (at: number) =>
  Effect.gen(function* () {
    yield* archived();
    yield* TestClock.setTime(at);
    return yield* removed();
  });

describe("complete since", () => {
  it.effect(
    "is null for every kind in a home where every delete was read just before, and stays null after a session is deleted",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* boot(
          { dir, models },
          Effect.gen(function* () {
            yield* chat(models);
            expect(since(dir)).toStrictEqual(allNull);
            yield* deleteAt(D);
            yield* eventually(dir, "SELECT session FROM deletions", 1);
          }),
        );
        expect(since(dir)).toStrictEqual(allNull);
        expect(rowsOf(dir, "SELECT count(*) AS n FROM witnessed")).toStrictEqual([{ n: 6 }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is the time of a delete made while pico/stats was off, for every kind, once pico/stats is on again",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* boot({ dir, models }, chat(models));
        yield* boot({ dir, models, stats: false }, deleteAt(D));
        yield* boot({ dir, models }, report());
        expect(since(dir)).toStrictEqual(allSince(D));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is the time of a delete made while only pico/completion was off, for request alone",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* boot({ dir, models }, chat(models));
        yield* boot(
          { dir, models, completion: false },
          Effect.gen(function* () {
            yield* deleteAt(D);
            yield* eventually(dir, "SELECT session FROM deletions", 1);
          }),
        );
        yield* boot({ dir, models }, report());
        expect(since(dir)).toStrictEqual({ ...allNull, request: D });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is the time of a delete made before a source was first seen, for the kind of that source alone",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* boot(
          { dir, models },
          Effect.gen(function* () {
            yield* chat(models);
            yield* deleteAt(D);
            yield* eventually(dir, "SELECT session FROM deletions", 1);
          }),
        );
        expect(since(dir)).toStrictEqual(allNull);
        const images = source("acme/images", [record("1")]);
        yield* boot({ dir, models, sources: [images.mount] }, report());
        expect(since(dir)).toStrictEqual({ ...allNull, request: D });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stays null when a delete fails and is retried, and is the time of a delete made after a restart with pico/stats off, though the failed one read everything",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const broken = { failing: true };
        const failing = Hooks.on(
          LoopApi.hooks.deleted,
          (value) =>
            broken.failing ? ActionFailed.failed("cleanup failed") : Effect.succeed(value),
          { stage: "final" },
        );
        yield* boot(
          { dir, models, handlers: failing },
          Effect.gen(function* () {
            yield* chat(models);
            yield* archived();
            const first = yield* failureOf(removed());
            expect(first.message).toContain("kept session");
            broken.failing = false;
            expect(yield* removed()).toStrictEqual({ _tag: "Deleted" });
            yield* eventually(dir, "SELECT session FROM deletions", 1);
          }),
        );
        expect(since(dir)).toStrictEqual(allNull);

        const again = yield* tempDir;
        broken.failing = true;
        yield* boot(
          { dir: again, models, handlers: failing },
          Effect.gen(function* () {
            yield* chat(models);
            yield* archived();
            yield* failureOf(removed());
          }),
        );
        yield* boot({ dir: again, models, stats: false }, deleteAt(D));
        yield* boot({ dir: again, models }, report());
        expect(since(again)).toStrictEqual(allSince(D));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is the time of a delete when an entry was written after the read and before the transcript deleted the session, and null when none was",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const writing = Hooks.on(
          LoopApi.hooks.deleted,
          (value) =>
            Effect.as(writeEntries(value.session, [{ kind: "note", data: "late" }]), value),
          { stage: "final" },
        );
        yield* boot(
          { dir, models, handlers: writing },
          Effect.gen(function* () {
            yield* chat(models);
            yield* deleteAt(D);
            yield* eventually(dir, "SELECT session FROM deletions", 1);
          }),
        );
        expect(since(dir)).toStrictEqual(allSince(D));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "reads again after an entry written during a read, so that it is complete when the write happened once, and is the time of the delete when every read is written during",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const outcome = (always: boolean) =>
          Effect.gen(function* () {
            const dir = yield* tempDir;
            let writes = 0;
            const images = source("acme/images", [record("1")], 2, () =>
              always || writes === 0
                ? Effect.asVoid(
                    Effect.suspend(() => {
                      writes += 1;
                      return writeEntries(S1, [{ kind: "note", data: String(writes) }]);
                    }),
                  )
                : Effect.void,
            );
            const passes = yield* boot(
              { dir, models, sources: [images.mount] },
              Effect.gen(function* () {
                yield* chat(models);
                writes = 0;
                const before = images.reads.length;
                yield* deleteAt(D);
                yield* eventually(dir, "SELECT session FROM deletions", 1);
                return images.reads.length - before;
              }),
            );
            return { passes, since: since(dir) };
          });
        expect(yield* outcome(false)).toStrictEqual({ passes: 2, since: allNull });
        expect(yield* outcome(true)).toStrictEqual({ passes: 3, since: allSince(D) });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lets a report that is reading hold a parent and its child's deletes, which then finish with every session witnessed",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const gate = yield* Deferred.make<void>();
        const reading = yield* Deferred.make<void>();
        const images = source("acme/images", [record("1")], 2, () =>
          Effect.andThen(Deferred.succeed(reading, undefined), Deferred.await(gate)),
        );
        yield* boot(
          { dir, models, sources: [...sessionsMounts, images.mount] },
          Effect.gen(function* () {
            yield* create(S1, dir);
            const spawned = yield* Actions.call(SessionsApi.actions.spawn, {
              prompt: "one",
              cwd: dir,
              session: S1,
            });
            if (spawned._tag !== "Spawned") return yield* Effect.die(spawned);
            const asking = yield* Effect.forkChild(report());
            yield* Deferred.await(reading);
            yield* archived(S1);
            const deleting = yield* Effect.forkChild(removed(S1));
            yield* Effect.repeat(Effect.yieldNow, { times: 50 });
            yield* Deferred.succeed(gate, undefined);
            expect(yield* Fiber.join(deleting)).toStrictEqual({ _tag: "Deleted" });
            yield* Fiber.join(asking);
            yield* eventually(dir, "SELECT session FROM deletions", 2);
          }),
        );
        expect(since(dir)).toStrictEqual(allNull);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "reads a source again when a write that passed every check before the read began commits during it, and reads at most three times",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const gate = yield* Deferred.make<void>();
        const written = yield* Deferred.make<void>();
        const Late = Plugin.api("zeta/late", {});
        const late = Plugin.define(Late, {
          requires: [KernelApi],
          setup: () =>
            Effect.as(
              Hooks.on(
                KernelApi.hooks["action-call"],
                (value) =>
                  value.call.action === "pico/transcript/write" && value.call.by === "test/ui"
                    ? Effect.as(Deferred.await(gate), value)
                    : Effect.succeed(value),
                { stage: "final" },
              ),
              {},
            ),
        });
        let armed = false;
        const images = source("acme/images", [record("1")], 2, () =>
          armed
            ? Effect.andThen(Deferred.succeed(gate, undefined), Deferred.await(written))
            : Effect.void,
        );
        const reads = yield* boot(
          { dir, models, sources: [images.mount, ["zeta-late", late]] },
          Effect.gen(function* () {
            yield* chat(models);
            const before = images.reads.length;
            yield* archived();
            yield* Effect.forkChild(
              Effect.andThen(
                Actions.call(TranscriptApi.actions.write, {
                  session: S1,
                  entries: [{ kind: "note", data: "late" }],
                }),
                Deferred.succeed(written, undefined),
              ),
            );
            yield* Effect.repeat(Effect.yieldNow, { times: 20 });
            armed = true;
            yield* removed();
            yield* eventually(dir, "SELECT session FROM deletions", 1);
            return images.reads.length - before;
          }),
        );
        expect(reads).toBe(2);
        expect(since(dir)).toStrictEqual(allNull);
      }).pipe(Effect.scoped),
  );

  it.effect("is the time of a delete made before a source listed a kind, for that kind alone", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      yield* boot(
        { dir, models, sources: [["acme-audit", audit(false)]] },
        Effect.gen(function* () {
          yield* chat(models);
          yield* deleteAt(D);
          yield* eventually(dir, "SELECT session FROM deletions", 1);
        }),
      );
      expect(since(dir)).toStrictEqual(allNull);
      yield* boot({ dir, models, sources: [["acme-audit", audit(true)]] }, report());
      expect(since(dir)).toStrictEqual({ ...allNull, tool: D });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "has a row of null for every kind in a start that read nothing, and is the time of a delete made with pico/completion off in the next start, before any read",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* boot({ dir, models }, create());
        expect(since(dir)).toStrictEqual(allNull);
        yield* boot(
          { dir, models, completion: false },
          Effect.gen(function* () {
            yield* deleteAt(D);
            yield* eventually(dir, "SELECT session FROM deletions", 1);
          }),
        );
        expect(since(dir)).toStrictEqual({ ...allNull, request: D });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stores a delete without a report after a read of the deleted sessions failed, which starts the listener again a second later",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const state = { armed: false, blocked: 0 };
        const arming = Hooks.on(
          LoopApi.hooks.deleted,
          (value) => {
            state.armed = true;
            return Effect.succeed(value);
          },
          { stage: "final" },
        );
        const blocking = Hooks.on(
          KernelApi.hooks["action-call"],
          (value) => {
            if (
              state.armed &&
              value.call.action === TranscriptApi.actions["deleted-sessions"].name
            ) {
              state.armed = false;
              state.blocked += 1;
              return Effect.succeed({ call: value.call, decision: Decision.block("no") });
            }
            return Effect.succeed(value);
          },
          { stage: "final" },
        );
        yield* boot(
          { dir, models, handlers: Effect.andThen(arming, blocking) },
          Effect.gen(function* () {
            yield* chat(models);
            yield* deleteAt(D);
            for (let tries = 0; state.blocked === 0 && tries < 100_000; tries += 1)
              yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
            expect(state.blocked).toBe(1);
            yield* TestClock.adjust("1 second");
            yield* eventually(dir, "SELECT session FROM deletions", 1);
          }),
        );
        expect(since(dir)).toStrictEqual(allNull);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stores a delete without a report after the database refused its write, which starts the listener again a second later",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const state = { tried: 0 };
        const counting = Hooks.on(
          KernelApi.hooks["action-call"],
          (value) => {
            if (value.call.action === TranscriptApi.actions["deleted-sessions"].name)
              state.tried += 1;
            return Effect.succeed(value);
          },
          { stage: "final" },
        );
        yield* boot(
          { dir, models, handlers: counting },
          Effect.gen(function* () {
            yield* chat(models);
            state.tried = 0;
            const db = new Database(`${dir}/stats/stats.db`);
            db.run(
              "CREATE TRIGGER refuse BEFORE INSERT ON deletions BEGIN SELECT RAISE(ABORT, 'disk full'); END",
            );
            yield* deleteAt(D);
            for (let tries = 0; state.tried === 0 && tries < 100_000; tries += 1)
              yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
            expect(state.tried).toBeGreaterThan(0);
            for (let tries = 0; tries < 200; tries += 1)
              yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
            expect(rowsOf(dir, "SELECT session FROM deletions")).toStrictEqual([]);
            db.run("DROP TRIGGER refuse");
            db.close();
            yield* TestClock.adjust("1 second");
            yield* eventually(dir, "SELECT session FROM deletions", 1);
            expect(since(dir)).toStrictEqual(allNull);
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("fails a report with the message of a refused read of the deleted sessions", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const refusing = Hooks.on(
        KernelApi.hooks["action-call"],
        (value) =>
          Effect.succeed(
            value.call.action === TranscriptApi.actions["deleted-sessions"].name
              ? { call: value.call, decision: Decision.block("deleted sessions are refused") }
              : value,
          ),
        { stage: "final" },
      );
      yield* boot(
        { dir, models, handlers: refusing },
        Effect.gen(function* () {
          const failure = yield* failureOf(report());
          expect(failure.message).toContain("deleted sessions are refused");
        }),
      );
    }).pipe(Effect.scoped),
  );
});
